const http = require('http')
const { Writable } = require('stream')
const { finished } = require('stream/promises')

// Lambda function URLs and API Gateway expect a streamed response to start with the status code and headers as JSON,
// followed by 8 null bytes, and then the body.
// Ref: https://docs.aws.amazon.com/apigateway/latest/developerguide/response-transfer-mode-lambda.html
const PRELUDE_CONTENT_TYPE = 'application/vnd.awslambda.http-integration-response'
const PRELUDE_DELIMITER = Buffer.alloc(8)

function writePrelude ({ responseStream, eventSourceResponse }) {
  const { statusCode, headers, multiValueHeaders, cookies } = eventSourceResponse
  responseStream.setContentType?.(PRELUDE_CONTENT_TYPE)
  responseStream.write(Buffer.concat([
    Buffer.from(JSON.stringify({ statusCode, headers, multiValueHeaders, cookies })),
    PRELUDE_DELIMITER
  ]))
}

// Normalizes the header formats supported by `response.writeHead` to a list of [name, value]
function getHeaderEntries (headers) {
  if (!Array.isArray(headers)) return Object.entries(headers || {})
  if (Array.isArray(headers[0])) return headers

  const entries = []
  for (let i = 0; i < headers.length; i += 2) {
    entries.push([headers[i], headers[i + 1]])
  }
  return entries
}

// The "connection" that the framework's response is sent to. Being a regular stream, it takes care of ordering,
// backpressure, and reporting a response that is destroyed before it's finished.
class ResponseStreamSocket extends Writable {
  constructor ({ responseStream }) {
    super({
      write: (chunk, encoding, callback) => {
        // Anything sent before the head is an informational response (e.g. 103 Early Hints), which can't be forwarded
        if (!this.isHeadSent || chunk.length === 0) return callback()
        responseStream.write(chunk, callback)
      },
      final: (callback) => { responseStream.end(callback) }
    })

    this.isHeadSent = false
    responseStream.on('error', (error) => this.destroy(error))
  }
}

module.exports = class StreamingResponse extends http.ServerResponse {
  constructor ({ request, responseStream, getEventSourceResponse }) {
    super({ method: request.method })

    // The event source takes care of framing the body
    this.useChunkedEncodingByDefault = false

    const socket = new ResponseStreamSocket({ responseStream })

    // NOTE: Express replaces the prototype of the response, so overrides have to be set on the instance
    this.writeHead = (statusCode, reason, headers) => {
      const entries = getHeaderEntries(typeof reason === 'string' ? headers : headers || reason)
      if (!this.headersSent) {
        entries.forEach(([name]) => this.removeHeader(name))
        entries.forEach(([name, value]) => this.appendHeader(name, value))
      }

      http.ServerResponse.prototype.writeHead.call(this, statusCode)

      // Prevents Node.js from sending the head as HTTP/1.1 text, and from sending the body in HTTP/1.1 chunks
      this._headerSent = true
      this.chunkedEncoding = false

      if (!socket.destroyed) {
        const responseHeaders = {}
        Object.entries(this.getHeaders()).forEach(([name, value]) => {
          if (name === 'transfer-encoding') return
          responseHeaders[name] = Array.isArray(value) ? value.map(String) : String(value)
        })
        const eventSourceResponse = getEventSourceResponse({ statusCode: this.statusCode, headers: responseHeaders })
        socket.isHeadSent = true
        writePrelude({ responseStream, eventSourceResponse })
      }

      return this
    }

    // Node.js' HTTP server normally takes care of the below
    Object.defineProperty(this, 'writableNeedDrain', {
      get: () => !this.destroyed && !this.finished && socket.writableNeedDrain
    })
    socket.on('drain', () => this.emit('drain'))
    this.on('finish', () => socket.end())
    // Frameworks destroy the request's connection when there's an error after the head was sent
    request.socket.on('close', () => socket.destroy())

    // Resolves once everything has been sent and the response stream has ended
    this.sent = finished(socket)
    // Avoids an unhandled rejection when the framework fails before this is awaited
    this.sent.catch(() => {})

    this.assignSocket(socket)
  }
}

module.exports.writePrelude = writePrelude
