const util = require('util')
const logger = require('./logger')
const { runWithCurrentInvoke } = require('./current-invoke')
const { getEventSource } = require('./event-sources')
const { getEventSourceNameBasedOnEvent } = require('./event-sources/utils')
const { getFramework } = require('./frameworks')
const makeResolver = require('./make-resolver')
const {
  endResponseStream,
  forwardRequestToNodeServer,
  isStreamingEventSource,
  respondToEventSourceWithError,
  streamResponseFromNodeServer
} = require('./transport')
const { DEFAULT_BINARY_ENCODINGS, DEFAULT_BINARY_CONTENT_TYPES } = require('./constants')

function getDefaultBinarySettings () {
  return {
    contentTypes: DEFAULT_BINARY_CONTENT_TYPES,
    contentEncodings: DEFAULT_BINARY_ENCODINGS
  }
}

function configure ({
  app: configureApp,
  logSettings,
  log: configureLog = logger(logSettings),
  framework: configureFramework = getFramework({ app: configureApp, log: configureLog }),
  binarySettings: configureBinarySettings,
  eventSourceName: configureEventSourceName,
  eventSource: configureEventFns,
  eventSourceRoutes: configureEventSourceRoutes,
  respondWithErrors: configureRespondWithErrors = process.env.NODE_ENV === 'development',
  useFullPath: configureUseFullPath = false
} = {}) {
  function proxy ({
    app = configureApp,
    framework = configureFramework,
    event = {},
    context = {},
    responseStream,
    eventSourceName = configureEventSourceName || getEventSourceNameBasedOnEvent({ event }),
    binarySettings = configureBinarySettings || getDefaultBinarySettings(),
    eventSource = configureEventFns || getEventSource({ eventSourceName }),
    eventSourceRoutes = configureEventSourceRoutes || {},
    log = configureLog,
    respondWithErrors = configureRespondWithErrors,
    useFullPath = configureUseFullPath
  }) {
    log.debug('SERVERLESS_EXPRESS:PROXY', () => ({
      event: util.inspect(event, { depth: null }),
      context: util.inspect(context, { depth: null }),
      eventSourceName,
      binarySettings,
      respondWithErrors
    }))

    if (responseStream && isStreamingEventSource({ eventSourceName })) {
      return runWithCurrentInvoke({ event, context }, () => streamResponseFromNodeServer({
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
      }))
    }

    const responsePromise = runWithCurrentInvoke({ event, context }, () => new Promise((resolve, reject) => {
      const promise = {
        resolve,
        reject
      }
      const resolver = makeResolver({
        promise
      })
      const handleError = (error) => {
        respondToEventSourceWithError({
          error,
          resolver,
          log,
          respondWithErrors,
          eventSourceName,
          eventSource,
          event
        })
      }

      try {
        forwardRequestToNodeServer({
          app,
          framework,
          event,
          context,
          resolver,
          eventSourceName,
          binarySettings,
          eventSource,
          eventSourceRoutes,
          useFullPath,
          log
        }).catch(handleError)
      } catch (error) {
        handleError(error)
      }
    }))

    if (!responseStream) return responsePromise

    // The event source needs the whole response at once, so stream what the function would otherwise have returned
    return responsePromise.then((response = null) => {
      responseStream.setContentType?.('application/json')
      return endResponseStream({ responseStream, body: JSON.stringify(response) })
    })
  }

  // NOTE: `responseStream` has a default value to keep `handler.length` at 2. The Node.js 24 Lambda runtime rejects
  // handlers with 3 parameters, because it takes the third one for a callback.
  async function handler (event, context, responseStream = null) {
    return proxy({
      event,
      context,
      // Older Lambda runtimes pass a callback as the third argument
      responseStream: typeof responseStream?.write === 'function' ? responseStream : null
    })
  }

  handler.log = configureLog

  return handler
}

module.exports = configure
