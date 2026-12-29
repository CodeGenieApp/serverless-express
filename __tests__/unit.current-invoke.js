const express = require('express')
const serverlessExpress = require('../src/index')
const { eventContext } = require('../src/middleware')
const { makeEvent, EACH_MATRIX } = require('../jest-helpers')

function makeBarrier (count) {
  let release
  const released = new Promise(resolve => { release = resolve })
  return () => {
    if (--count === 0) release()
    return released
  }
}

describe.each(EACH_MATRIX)('%s:%s: current invoke', (eventSourceName) => {
  function makeInvocation (id) {
    return {
      event: makeEvent({ eventSourceName, path: '/', httpMethod: 'GET' }),
      context: { id }
    }
  }

  test('overlapping invocations only see their own event and context', async () => {
    const app = express()
    const waitForAll = makeBarrier(2)
    const seen = []
    app.use(eventContext())
    app.get('/', async (req, res) => {
      const before = serverlessExpress.getCurrentInvoke()
      await waitForAll()
      const after = serverlessExpress.getCurrentInvoke()
      seen.push({ before, after, middleware: req.apiGateway })
      res.json({ id: after.context.id })
    })
    const handler = serverlessExpress({ app })
    const a = makeInvocation('a')
    const b = makeInvocation('b')

    const [responseA, responseB] = await Promise.all([
      handler(a.event, a.context),
      handler(b.event, b.context)
    ])

    expect(JSON.parse(responseA.body)).toEqual({ id: 'a' })
    expect(JSON.parse(responseB.body)).toEqual({ id: 'b' })
    expect(seen).toHaveLength(2)
    for (const { before, after, middleware } of seen) {
      const own = before.context.id === 'a' ? a : b
      for (const invoke of [before, after, middleware]) {
        expect(invoke.event).toBe(own.event)
        expect(invoke.context).toBe(own.context)
      }
    }
  })

  test('the invocation is not retained once it has completed', async () => {
    const app = express()
    app.get('/', (req, res) => res.json({}))
    const { event, context } = makeInvocation('a')

    await serverlessExpress({ app })(event, context)

    expect(serverlessExpress.getCurrentInvoke()).toEqual({})
  })
})

test('the invocation is available after the request body has been parsed', async () => {
  const app = express()
  app.use(express.json())
  app.post('/', (req, res) => {
    res.json({ id: serverlessExpress.getCurrentInvoke().context.id, body: req.body })
  })
  const event = makeEvent({
    eventSourceName: 'AWS_API_GATEWAY_V2',
    path: '/',
    httpMethod: 'POST',
    body: JSON.stringify({ hello: 'world' }),
    multiValueHeaders: { 'content-type': ['application/json'] }
  })

  const response = await serverlessExpress({ app })(event, { id: 'a' })

  expect(JSON.parse(response.body)).toEqual({ id: 'a', body: { hello: 'world' } })
})
