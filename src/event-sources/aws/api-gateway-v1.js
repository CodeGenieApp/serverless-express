const { getRequestValuesFromEvent, getFullPathWithQueryStringParams, getMultiValueHeaders } = require('../utils')

function getRequestValuesFromApiGatewayEvent ({ event, useFullPath = false }) {
  if (!useFullPath) return getRequestValuesFromEvent({ event })

  return getRequestValuesFromEvent({ event, path: getFullPathWithQueryStringParams({ event }) })
}

function getResponseToApiGateway ({
  statusCode,
  body,
  headers,
  isBase64Encoded
}) {
  const multiValueHeaders = getMultiValueHeaders({ headers })
  const transferEncodingHeader = multiValueHeaders['transfer-encoding']

  // chunked transfer not currently supported by API Gateway
  if (transferEncodingHeader && transferEncodingHeader.includes('chunked')) {
    multiValueHeaders['transfer-encoding'] = transferEncodingHeader.filter(headerValue => headerValue !== 'chunked')
  }

  return {
    statusCode,
    body,
    multiValueHeaders,
    isBase64Encoded
  }
}

module.exports = {
  getRequest: getRequestValuesFromApiGatewayEvent,
  getResponse: getResponseToApiGateway
}
