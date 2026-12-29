const express5 = require('express')
const express4 = require('express-v4')
const serverlessExpress = require('../src/index')
const { makeEvent } = require('../jest-helpers')

const wait = () => new Promise(resolve => setTimeout(resolve, 5))

describe.each([
  ['v4', express4],
  ['v5', express5]
])('express %s', (version, express) => {
  let app
  let request

  beforeEach(() => {
    app = express()
    const instance = serverlessExpress({ app })
    request = (event) => instance(makeEvent({ eventSourceName: 'AWS_API_GATEWAY_V2', path: '/users', ...event }))
  })

  // https://github.com/CodeGenieApp/serverless-express/issues/698
  test.each(['GET', 'POST'])('%s missing route responds with 404', async (httpMethod) => {
    const response = await request({ httpMethod, body: httpMethod === 'POST' ? '{"a":1}' : undefined })
    expect(response.statusCode).toBe(404)
  })

  // https://github.com/CodeGenieApp/serverless-express/issues/698
  test('missing route responds with 404 after an async middleware', async () => {
    app.use((req, res, next) => { wait().then(() => next()) })
    const response = await request({ httpMethod: 'GET' })
    expect(response.statusCode).toBe(404)
  })

  // https://github.com/CodeGenieApp/serverless-express/issues/693
  test('body is parsed after an async middleware', async () => {
    app.use((req, res, next) => { wait().then(() => next()) })
    app.use(express.json())
    app.post('/users', (req, res) => res.json({ received: req.body }))
    const response = await request({
      httpMethod: 'POST',
      body: '{"name":"Sam"}',
      multiValueHeaders: { 'content-type': ['application/json'] }
    })
    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toEqual({ received: { name: 'Sam' } })
  })
})
