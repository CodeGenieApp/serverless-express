const { PassThrough, Readable, Writable } = require('stream')
const { pipeline } = require('stream/promises')
const { setTimeout: wait } = require('timers/promises')
const express5 = require('express')
const express4 = require('express-v4')
const compression = require('compression')
const zlib = require('zlib')
const serverlessExpress = require('../src/index')
const { makeEvent } = require('../jest-helpers')

function makeResponseStream (options) {
  const chunks = []
  const responseStream = new Writable({
    write (chunk, encoding, callback) {
      chunks.push(chunk)
      setImmediate(callback)
    },
    ...options
  })
  responseStream.setContentType = jest.fn()
  responseStream.chunks = chunks
  return responseStream
}

function parse ({ chunks }) {
  const output = Buffer.concat(chunks)
  const delimiterIndex = output.indexOf(Buffer.alloc(8))
  return {
    prelude: JSON.parse(output.subarray(0, delimiterIndex)),
    body: output.subarray(delimiterIndex + 8)
  }
}

describe.each([
  ['v4', express4],
  ['v5', express5]
])('response streaming: express %s', (version, express) => {
  let app
  let instance
  let responseStream

  beforeEach(() => {
    app = express()
    app.set('env', 'test') // don't print errors
    instance = serverlessExpress({ app, logSettings: { level: 'none' } })
    responseStream = makeResponseStream()
  })

  const request = ({ eventSourceName = 'AWS_API_GATEWAY_V2', ...event } = {}) =>
    instance(makeEvent({ eventSourceName, path: '/users', httpMethod: 'GET', ...event }), {}, responseStream)

  test('sends the head and each chunk as soon as the app writes them', async () => {
    const source = new PassThrough()
    app.get('/users', (req, res) => {
      res.status(201).set('Content-Type', 'text/event-stream').cookie('a', '1').cookie('b', '2')
      source.pipe(res)
    })
    const promise = request()

    source.write('one')
    await wait(20)
    expect(parse(responseStream).prelude).toEqual({
      statusCode: 201,
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'x-powered-by': 'Express' },
      cookies: ['a=1; Path=/', 'b=2; Path=/']
    })
    expect(parse(responseStream).body.toString()).toBe('one')
    expect(responseStream.writableEnded).toBe(false)

    source.end('two')
    await promise
    expect(parse(responseStream).body.toString()).toBe('onetwo')
    expect(responseStream.writableFinished).toBe(true)
    expect(responseStream.setContentType).toHaveBeenCalledWith('application/vnd.awslambda.http-integration-response')
  })

  test('uses multiValueHeaders for API Gateway V1', async () => {
    app.get('/users', (req, res) => { res.cookie('a', '1').cookie('b', '2').json({ ok: true }) })
    await request({ eventSourceName: 'AWS_API_GATEWAY_V1' })
    const { prelude, body } = parse(responseStream)
    expect(prelude.statusCode).toBe(200)
    expect(prelude.multiValueHeaders['set-cookie']).toEqual(['a=1; Path=/', 'b=2; Path=/'])
    expect(JSON.parse(body)).toEqual({ ok: true })
  })

  test('flushHeaders sends the head before the body', async () => {
    let end
    app.get('/users', (req, res) => {
      res.flushHeaders()
      end = () => res.end()
    })
    const promise = request()
    await wait(20)
    expect(parse(responseStream).prelude.statusCode).toBe(200)
    end()
    await promise
    expect(parse(responseStream).body).toHaveLength(0)
  })

  test.each([
    ['object', { 'X-Test': 'a', 'Content-Length': 2 }],
    ['flat array', ['X-Test', 'a', 'Content-Length', 2]]
  ])('writeHead with headers as %s', async (name, headers) => {
    app.get('/users', (req, res) => {
      res.setHeader('X-Test', 'replaced')
      res.writeHead(202, 'Custom message', headers).end('hi')
    })
    await request()
    const { prelude, body } = parse(responseStream)
    expect(prelude).toMatchObject({ statusCode: 202, headers: { 'x-test': 'a', 'content-length': '2' } })
    expect(body.toString()).toBe('hi')
  })

  test('does not add HTTP/1.1 framing', async () => {
    app.get('/users', (req, res) => {
      res.writeEarlyHints({ link: '</a.css>; rel=preload' })
      res.set('Transfer-Encoding', 'chunked')
      res.write('one')
      res.end('two')
    })
    await request()
    const { prelude, body } = parse(responseStream)
    expect(prelude.headers).not.toHaveProperty('transfer-encoding')
    expect(body.toString()).toBe('onetwo')
  })

  test('responses without a body', async () => {
    app.get('/users', (req, res) => { res.sendStatus(204) })
    await request()
    expect(parse(responseStream).prelude.statusCode).toBe(204)
    expect(parse(responseStream).body).toHaveLength(0)
  })

  test('reads the request body', async () => {
    app.use(express.json())
    app.post('/users', (req, res) => { res.json(req.body) })
    await request({
      httpMethod: 'POST',
      body: '{"name":"Sam"}',
      multiValueHeaders: { 'content-type': ['application/json'] }
    })
    expect(JSON.parse(parse(responseStream).body)).toEqual({ name: 'Sam' })
  })

  test('binary and compressed bodies are sent as is', async () => {
    const data = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256))
    app.use(compression({ filter: () => true }))
    app.get('/users', (req, res) => { res.type('png').send(data) })
    await request({ multiValueHeaders: { 'accept-encoding': ['gzip'] } })
    const { prelude, body } = parse(responseStream)
    expect(prelude.headers['content-encoding']).toBe('gzip')
    expect(zlib.gunzipSync(body).equals(data)).toBe(true)
  })

  test('applies backpressure to the app', async () => {
    let produced = 0
    let release
    responseStream = makeResponseStream({
      write (chunk, encoding, callback) {
        this.chunks.push(chunk)
        if (release === undefined) release = callback
        else callback()
      }
    })
    app.get('/users', async (req, res) => {
      const chunk = Buffer.alloc(16 * 1024, 'a')
      const source = () => Readable.from((function * () {
        for (let i = 0; i < 50; i++) {
          produced++
          yield chunk
        }
      })(), { highWaterMark: 1 })
      await pipeline(source(), res, { end: false })
      // A second source must not get stuck on backpressure left over from the first one
      source().pipe(res)
    })
    const promise = request()
    await wait(30)
    expect(produced).toBeLessThan(20)
    release()
    await promise
    expect(parse(responseStream).body).toHaveLength(100 * 16 * 1024)
  })

  test('responds with 500 when the response is destroyed before the head is sent', async () => {
    app.get('/users', (req, res) => { res.destroy(new Error('nope')) })
    await request()
    const { prelude, body } = parse(responseStream)
    expect(prelude.statusCode).toBe(500)
    expect(body).toHaveLength(0)
    expect(responseStream.writableFinished).toBe(true)
  })

  test('respondWithErrors includes the stack', async () => {
    instance = serverlessExpress({ app, respondWithErrors: true, logSettings: { level: 'none' } })
    app.get('/users', (req, res) => { res.destroy(new Error('nope')) })
    await request()
    expect(parse(responseStream).body.toString()).toMatch('Error: nope')
  })

  test('rejects when the app fails after the head was sent', async () => {
    app.get('/users', (req, res, next) => {
      res.write('partial')
      setTimeout(() => next(new Error('nope')), 5)
    })
    await expect(request()).rejects.toThrow()
    expect(parse(responseStream).body.toString()).toBe('partial')
    expect(responseStream.writableEnded).toBe(false)
  })

  test('rejects when the response stream fails', async () => {
    responseStream = makeResponseStream({ write (chunk, encoding, callback) { callback(new Error('gone')) } })
    app.get('/users', (req, res) => { res.send('hi') })
    await expect(request()).rejects.toThrow('gone')
  })

  test('getCurrentInvoke is available', async () => {
    app.get('/users', (req, res) => { res.json(serverlessExpress.getCurrentInvoke().event.rawPath) })
    await request()
    expect(JSON.parse(parse(responseStream).body)).toBe('/users')
  })

  test('supports useFullPath', async () => {
    instance = serverlessExpress({ app, useFullPath: true, logSettings: { level: 'none' } })
    app.get('/foo/users', (req, res) => { res.send(req.url) })
    await request({
      eventSourceName: 'AWS_API_GATEWAY_V1',
      path: '/foo/users',
      resource: '/foo/{proxy+}',
      pathParameters: { proxy: 'users' },
      multiValueQueryStringParameters: { a: ['1'] }
    })
    expect(parse(responseStream).body.toString()).toMatch(/^\/foo\/users\?/)
  })

  test('event sources without streaming support get the whole response', async () => {
    app.get('/users', (req, res) => { res.json({ ok: true }) })
    await request({ eventSourceName: 'AWS_ALB' })
    const response = JSON.parse(Buffer.concat(responseStream.chunks))
    expect(response).toMatchObject({ statusCode: 200, body: '{"ok":true}', isBase64Encoded: false })
    expect(responseStream.writableFinished).toBe(true)
  })

  test('responses are buffered when the third argument is a callback', async () => {
    app.get('/users', (req, res) => { res.send('hi') })
    const event = makeEvent({ eventSourceName: 'AWS_API_GATEWAY_V2', path: '/users', httpMethod: 'GET' })
    const response = await instance(event, {}, () => {})
    expect(response).toMatchObject({ statusCode: 200, body: 'hi' })
  })
})

// The Node.js 24 Lambda runtime refuses to start when a non-streaming handler has 3 or more parameters
test('handler has 2 parameters', () => {
  expect(serverlessExpress({ app: express5() })).toHaveLength(2)
})
