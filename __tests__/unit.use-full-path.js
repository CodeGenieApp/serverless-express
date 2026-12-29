const express = require('express')
const serverlessExpress = require('../src/index')
const { makeEvent } = require('../jest-helpers')

const app = express()
app.use((req, res) => res.send(req.originalUrl))

async function getUrl ({ useFullPath, basePathMatched, ...eventValues }) {
  const event = makeEvent({ eventSourceName: 'AWS_API_GATEWAY_V1', path: '/', httpMethod: 'GET' })
  Object.assign(event, { multiValueQueryStringParameters: null, pathParameters: null }, eventValues)
  event.requestContext = { ...event.requestContext, customDomain: basePathMatched && { basePathMatched } }
  const response = await serverlessExpress({ app, useFullPath })(event)
  expect(response.statusCode).toBe(200)
  return response.body
}

const nested = { resource: '/foo/{proxy+}', path: '/foo/bar', pathParameters: { proxy: 'bar' } }

describe('useFullPath', () => {
  test.each([undefined, false])('%s: only the part matched by {proxy+} is used', async (useFullPath) => {
    expect(await getUrl({ ...nested, useFullPath })).toBe('/bar')
  })

  test.each([
    ['nested proxy resource', nested, '/foo/bar'],
    ['query string', { ...nested, multiValueQueryStringParameters: { a: ['1', '2'] } }, '/foo/bar?a=1&a=2'],
    ['trailing slash', { resource: '/{proxy+}', path: '/foo/', pathParameters: { proxy: 'foo' } }, '/foo/'],
    ['static resource', { resource: '/foo', path: '/foo' }, '/foo'],
    ['custom domain, nested proxy resource', { ...nested, path: '/base/foo/bar', basePathMatched: 'base' }, '/foo/bar'],
    ['custom domain, static resource', { resource: '/foo', path: '/base/foo', basePathMatched: 'base' }, '/foo'],
    ['custom domain, root', { resource: '/', path: '/base', basePathMatched: 'base' }, '/'],
    ['custom domain, multi-level base path', { ...nested, path: '/a/v1.0/foo/bar', basePathMatched: 'a/v1.0' }, '/foo/bar'],
    ['base path that is only a partial segment match', { resource: '/{proxy+}', path: '/based/x', pathParameters: { proxy: 'based/x' }, basePathMatched: 'base' }, '/based/x']
  ])('true: %s', async (_name, eventValues, expected) => {
    expect(await getUrl({ ...eventValues, useFullPath: true })).toBe(expected)
  })
})
