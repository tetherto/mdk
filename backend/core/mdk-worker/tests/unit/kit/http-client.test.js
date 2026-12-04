'use strict'

const test = require('brittle')
const http = require('http')
const { once } = require('events')
const HttpClient = require('../../../lib/kit/http-client')
const { HttpError } = HttpClient

// A local server that records each request and answers with `handler`.
async function serve (t, handler) {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() }
      seen.push(entry)
      handler(req, res, entry)
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.teardown(() => {
    server.closeAllConnections()
    return new Promise((resolve) => server.close(resolve))
  })
  return { base: `http://127.0.0.1:${server.address().port}`, seen }
}

// The error a promise rejects with (fails the test when it resolves).
async function rejection (t, promise) {
  try {
    await promise
  } catch (err) {
    return err
  }
  t.fail('expected a rejection')
  return {}
}

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

test('absolute URL with qs and json encoding (the Antspace read shape)', async (t) => {
  const { base, seen } = await serve(t, (req, res) => json(res, 200, { ok: true, params: { temp: 30 } }))
  const client = new HttpClient({ timeout: 5000 })
  const { body, headers } = await client.get(`${base}/cooler`, { qs: { operation: 'coolerState' }, encoding: 'json' })
  t.alike(body, { ok: true, params: { temp: 30 } })
  t.is(headers['content-type'], 'application/json')
  t.is(seen[0].method, 'GET')
  t.is(seen[0].url, '/cooler?operation=coolerState')

  await client.request(`${base}/cooler`, { qs: { operation: 'setTemp', temp: 28 }, encoding: 'json' })
  t.is(seen[1].method, 'GET', 'request() defaults to GET')
  t.is(seen[1].url, '/cooler?operation=setTemp&temp=28')
})

test('relative paths join baseUrl, and client qs, request qs and an existing query all merge', async (t) => {
  const { base, seen } = await serve(t, (req, res) => res.end('ok'))
  const client = new HttpClient({ baseUrl: `${base}/api/`, qs: { key: 'k' } })
  await client.get('/v2/x')
  await client.get('v2/y?a=1', { qs: { b: 2 } })
  await client.get('v2/z', { qs: 'raw=1&c=3' })
  t.alike(seen.map((r) => r.url), ['/api/v2/x?key=k', '/api/v2/y?a=1&key=k&b=2', '/api/v2/z?key=k&raw=1&c=3'])
})

test('JSON POST with custom headers (the pool API shape)', async (t) => {
  const { base, seen } = await serve(t, (req, res) => json(res, 200, { data: { balance: 1.5 } }))
  const client = new HttpClient({ baseUrl: base, timeout: 30000 })
  const ac = new AbortController()
  const { body } = await client.post('/v2/assets/balance', {
    headers: { 'F2P-API-SECRET': 's3cret' },
    encoding: 'json',
    body: { mining_user_name: 'u', currency: 'bitcoin' },
    timeout: 30000,
    signal: ac.signal
  })
  t.alike(body, { data: { balance: 1.5 } })
  t.is(seen[0].method, 'POST')
  t.is(seen[0].url, '/v2/assets/balance')
  t.is(seen[0].headers['content-type'], 'application/json')
  t.is(seen[0].headers['f2p-api-secret'], 's3cret')
  t.alike(JSON.parse(seen[0].body), { mining_user_name: 'u', currency: 'bitcoin' })
})

test('split encodings, text default, Buffer response and basic auth', async (t) => {
  const { base, seen } = await serve(t, (req, res) => res.end('plain'))
  const client = new HttpClient({ baseUrl: base })

  const sent = await client.put('/a', { encoding: { req: 'json', res: 'text' }, body: { x: 1 } })
  t.is(sent.body, 'plain')
  t.is(seen[0].headers['content-type'], 'application/json')
  t.is(seen[0].body, '{"x":1}')

  t.is((await client.get('/b')).body, 'plain', 'text is the default response encoding')
  const buf = (await client.get('/c', { encoding: 'binary' })).body
  t.ok(Buffer.isBuffer(buf))
  t.is(buf.toString(), 'plain')

  await client.get('/d', { auth: { username: 'root', password: 'pw' } })
  t.is(seen[3].headers.authorization, `Basic ${Buffer.from('root:pw').toString('base64')}`)
})

test('a non-2xx response rejects with HttpError carrying status, headers and the parsed body', async (t) => {
  const { base } = await serve(t, (req, res) => json(res, 503, { error: 'busy' }, { 'retry-after': '5' }))
  const client = new HttpClient({ baseUrl: base })
  const err = await rejection(t, client.get('/x', { encoding: 'json' }))
  t.ok(err instanceof HttpError)
  t.is(err.message, 'ERR_HTTP: 503 - Service Unavailable')
  t.is(err.status, 503)
  t.is(err.headers['retry-after'], '5')
  t.alike(err.response, { error: 'busy' })
  t.alike(err.toJSON().response, { error: 'busy' })
})

test('an error response whose body does not parse still rejects with HttpError, not a parse error', async (t) => {
  const { base } = await serve(t, (req, res) => { res.writeHead(500); res.end('<html>oops</html>') })
  const client = new HttpClient({ baseUrl: base })
  const err = await rejection(t, client.get('/x', { encoding: 'json' }))
  t.ok(err instanceof HttpError)
  t.is(err.status, 500)
  t.is(err.response, null)
})

test('a 2xx response that is not the expected JSON rejects with the parse error', async (t) => {
  const { base } = await serve(t, (req, res) => res.end('not json'))
  const client = new HttpClient({ baseUrl: base })
  const err = await rejection(t, client.get('/x', { encoding: 'json' }))
  t.ok(err instanceof SyntaxError)
  t.absent(err instanceof HttpError)
})

test('the client timeout and a per-request timeout abort a request that never answers', async (t) => {
  const { base } = await serve(t, () => {}) // never responds
  const client = new HttpClient({ baseUrl: base, timeout: 100 })
  const start = Date.now()
  t.is((await rejection(t, client.get('/hang'))).name, 'TimeoutError')
  t.ok(Date.now() - start < 2000, 'client default timeout applied')

  const noDefault = new HttpClient({ baseUrl: base })
  t.is((await rejection(t, noDefault.get('/hang', { timeout: 100 }))).name, 'TimeoutError')
})

test('an external signal cancels the request, alone or alongside a timeout', async (t) => {
  const { base } = await serve(t, () => {})
  const client = new HttpClient({ baseUrl: base, timeout: 10000 })
  const ac = new AbortController()
  const p = client.get('/hang', { signal: ac.signal })
  setTimeout(() => ac.abort(), 50)
  t.is((await rejection(t, p)).name, 'AbortError')

  const pre = new AbortController()
  pre.abort()
  t.is((await rejection(t, new HttpClient({ baseUrl: base }).get('/x', { signal: pre.signal }))).name, 'AbortError')
})

test('redirects are not followed unless asked', async (t) => {
  const { base, seen } = await serve(t, (req, res) => {
    if (req.url === '/old') { res.writeHead(302, { location: '/new' }); return res.end() }
    res.end('moved here')
  })
  const client = new HttpClient({ baseUrl: base })
  const err = await rejection(t, client.get('/old'))
  t.ok(err instanceof HttpError)
  t.is(err.status, 302)
  t.is(err.headers.location, '/new')
  t.is((await client.get('/old', { redirect: true })).body, 'moved here')
  t.alike(seen.map((r) => r.url), ['/old', '/old', '/new'])
})

test('response headers are a plain object, with a repeated set-cookie as an array', async (t) => {
  const { base } = await serve(t, (req, res) => {
    res.writeHead(200, { 'set-cookie': req.url === '/one' ? ['a=1'] : ['a=1', 'b=2'], 'x-id': '7' })
    res.end()
  })
  const client = new HttpClient({ baseUrl: base })
  const one = await client.get('/one')
  t.is(one.headers['set-cookie'], 'a=1')
  t.is(one.headers['x-id'], '7')
  t.alike((await client.get('/two')).headers['set-cookie'], ['a=1', 'b=2'])
})

test('HEAD reads no body; a non-http URL is refused before any request', async (t) => {
  const { base, seen } = await serve(t, (req, res) => res.end('ignored'))
  const client = new HttpClient({ baseUrl: base })
  const head = await client.head('/x')
  t.is(head.body, null)
  t.is(seen[0].method, 'HEAD')

  await t.exception(new HttpClient().get('/no-base'), /ERR_HTTP_URL_INVALID/)
  await t.exception(new HttpClient().get('file:///etc/passwd'), /ERR_HTTP_URL_INVALID/)
  t.is(seen.length, 1)
})

test('start/stop follow the facility callback shape', (t) => {
  t.plan(2)
  const client = new HttpClient()
  client.start(() => t.pass('start'))
  client.stop(() => t.pass('stop'))
})

test('a response larger than maxBytes is refused, declared or streamed', async (t) => {
  const big = 'x'.repeat(2048)
  const { base } = await serve(t, (req, res) => {
    if (req.url === '/declared') { res.writeHead(200, { 'content-length': big.length }); res.end(big); return }
    if (req.url === '/streamed') { res.writeHead(200); res.write(big.slice(0, 1024)); res.end(big.slice(1024)); return }
    if (req.url === '/error') { res.writeHead(500); res.end(big); return }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}')
  })
  const client = new HttpClient({ baseUrl: base, maxBytes: 1000 })

  for (const p of ['/declared', '/streamed', '/error']) {
    const err = await rejection(t, client.get(p))
    t.ok(/^ERR_HTTP_RESPONSE_TOO_LARGE/.test(err.message), `${p}: ${err.message}`)
  }
  t.alike((await client.get('/small', { encoding: 'json' })).body, { ok: true }, 'a small body still parses')
  t.is((await client.get('/declared', { maxBytes: 0 })).body.length, big.length, 'maxBytes: 0 per request lifts the cap')
  t.is(new HttpClient().maxBytes, HttpClient.DEFAULT_MAX_BYTES, 'capped by default')
})
