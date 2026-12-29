const util = require('util')
const ServerlessRequest = require('./request')
const ServerlessResponse = require('./response')
const StreamingResponse = require('./streaming-response')
const { getEventSource } = require('./event-sources')
const Response = require('./response')
const isBinary = require('./is-binary')

// Other event sources don't support response streaming
const STREAMING_EVENT_SOURCE_NAMES = ['AWS_API_GATEWAY_V1', 'AWS_API_GATEWAY_V2']

function isStreamingEventSource ({ eventSourceName }) {
  return STREAMING_EVENT_SOURCE_NAMES.includes(eventSourceName)
}

function forwardResponse ({
  binarySettings,
  response,
  resolver,
  eventSource,
  event,
  log
}) {
  const statusCode = response.statusCode
  const headers = Response.headers(response)
  const isBase64Encoded = isBinary({
    headers,
    binarySettings
  })
  const encoding = isBase64Encoded ? 'base64' : 'utf8'
  const body = Response.body(response).toString(encoding)
  const logBody = isBase64Encoded ? '[BASE64_ENCODED]' : body

  log.debug('SERVERLESS_EXPRESS:FORWARD_RESPONSE:EVENT_SOURCE_RESPONSE_PARAMS', {
    statusCode,
    body: logBody,
    headers,
    isBase64Encoded
  })

  const successResponse = eventSource.getResponse({
    event,
    statusCode,
    body,
    headers,
    isBase64Encoded,
    response
  })

  log.debug('SERVERLESS_EXPRESS:FORWARD_RESPONSE:EVENT_SOURCE_RESPONSE', () => ({
    successResponse: util.inspect(successResponse, { depth: null }),
    body: logBody
  }))

  resolver.succeed({
    response: successResponse
  })
}

function respondToEventSourceWithError ({
  error,
  resolver,
  log,
  respondWithErrors,
  eventSourceName,
  eventSource,
  event
}) {
  log.error('SERVERLESS_EXPRESS:RESPOND_TO_EVENT_SOURCE_WITH_ERROR', error)

  if (
    eventSourceName !== 'AWS_ALB' &&
    eventSourceName !== 'AWS_LAMBDA_EDGE' &&
    eventSourceName !== 'AWS_API_GATEWAY_V1' &&
    eventSourceName !== 'AWS_API_GATEWAY_V2' &&
    eventSourceName !== 'AZURE_HTTP_FUNCTION_V3' &&
    eventSourceName !== 'AZURE_HTTP_FUNCTION_V4'
  ) {
    resolver.fail({ error })
    return
  }

  const body = respondWithErrors ? error.stack : ''
  const errorResponse = eventSource.getResponse({
    event,
    statusCode: 500,
    body,
    headers: {},
    isBase64Encoded: false
  })

  resolver.succeed({ response: errorResponse })
}

async function getRequestResponse ({
  method,
  headers,
  body,
  remoteAddress,
  path
}) {
  const request = new ServerlessRequest({
    method,
    headers,
    body,
    remoteAddress,
    url: path
  })
  await waitForStreamComplete(request)

  const response = new ServerlessResponse(request)

  return { request, response }
}

function markHttpRequestAsCompleted (request) {
  request.complete = true
  request.readable = false
}

function waitForStreamComplete (stream) {
  if (stream.complete || stream.writableEnded) {
    return stream
  }

  return new Promise((resolve, reject) => {
    stream.once('error', complete)
    stream.once('end', complete)
    stream.once('finish', complete)

    let isComplete = false

    function complete (err) {
      if (isComplete) {
        return
      }

      isComplete = true

      stream.removeListener('error', complete)
      stream.removeListener('end', complete)
      stream.removeListener('finish', complete)

      if (err) {
        reject(err)
      } else {
        resolve(stream)
      }
    }
  })
}
async function forwardRequestToNodeServer ({
  app,
  framework,
  event,
  context,
  resolver,
  eventSourceName,
  binarySettings,
  eventSource = getEventSource({ eventSourceName }),
  eventSourceRoutes,
  useFullPath,
  log
}) {
  const requestValues = eventSource.getRequest({ event, context, log, useFullPath })

  if (!requestValues.path && eventSourceRoutes[eventSourceName]) {
    requestValues.path = eventSourceRoutes[eventSourceName]
  }

  log.debug('SERVERLESS_EXPRESS:FORWARD_REQUEST_TO_NODE_SERVER:REQUEST_VALUES', { requestValues })
  const { request, response } = await getRequestResponse(requestValues)
  await framework.sendRequest({ app, request, response })
  // The app may still be reading the request (e.g. a body parser running after an async middleware),
  // so it can't be marked as completed until the response has ended.
  await waitForStreamComplete(response)
  markHttpRequestAsCompleted(request)
  log.debug('SERVERLESS_EXPRESS:FORWARD_REQUEST_TO_NODE_SERVER:RESPONSE', { response })
  forwardResponse({
    binarySettings,
    response,
    resolver,
    eventSource,
    event,
    log
  })
  return response
}

async function streamResponseFromNodeServer ({
  app,
  framework,
  event,
  context,
  responseStream,
  eventSourceName,
  eventSource,
  eventSourceRoutes,
  useFullPath,
  respondWithErrors,
  log
}) {
  let response

  try {
    const requestValues = eventSource.getRequest({ event, context, log, useFullPath })

    if (!requestValues.path && eventSourceRoutes[eventSourceName]) {
      requestValues.path = eventSourceRoutes[eventSourceName]
    }

    log.debug('SERVERLESS_EXPRESS:STREAM_RESPONSE_FROM_NODE_SERVER:REQUEST_VALUES', { requestValues })
    const { path, ...otherRequestValues } = requestValues
    const request = new ServerlessRequest({ ...otherRequestValues, url: path })
    response = new StreamingResponse({
      request,
      responseStream,
      getEventSourceResponse: ({ statusCode, headers }) => eventSource.getResponse({
        event,
        statusCode,
        body: '',
        headers,
        isBase64Encoded: false,
        response
      })
    })
    await Promise.all([framework.sendRequest({ app, request, response }), response.sent])
    markHttpRequestAsCompleted(request)
  } catch (error) {
    log.error('SERVERLESS_EXPRESS:STREAM_RESPONSE_FROM_NODE_SERVER_ERROR', error)

    const isHeadSent = response?.socket?.isHeadSent
    // Ignore anything the app sends from here on
    response?.destroy()

    // It's too late to change the status code, so let Lambda report that the response is incomplete
    if (isHeadSent) throw error

    StreamingResponse.writePrelude({
      responseStream,
      eventSourceResponse: eventSource.getResponse({
        event,
        statusCode: 500,
        body: '',
        headers: {},
        isBase64Encoded: false
      })
    })
    await endResponseStream({ responseStream, body: respondWithErrors ? error.stack : '' })
  }
}

function endResponseStream ({ responseStream, body }) {
  return new Promise((resolve, reject) => {
    responseStream.on('error', reject)
    if (body) responseStream.write(body)
    responseStream.end(resolve)
  })
}

module.exports = {
  isStreamingEventSource,
  streamResponseFromNodeServer,
  endResponseStream,
  forwardResponse,
  respondToEventSourceWithError,
  forwardRequestToNodeServer,
  getRequestResponse
}
