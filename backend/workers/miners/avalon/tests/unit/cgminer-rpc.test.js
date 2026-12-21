'use strict'

const test = require('brittle')
const net = require('net')
const { once } = require('events')
const { createCgminerRpc } = require('../../lib/cgminer-rpc')

// `reply` answers each connection with the text and closes; null accepts
// and never answers. `connections` counts what the server accepted.
async function server (t, reply) {
  const sockets = new Set()
  const srv = net.createServer((socket) => {
    sockets.add(socket)
    srv.connections++
    socket.on('close', () => sockets.delete(socket))
    if (reply !== null) socket.once('data', (cmd) => socket.end(`${reply}:${cmd}`))
  })
  srv.connections = 0
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.teardown(() => {
    for (const socket of sockets) socket.destroy()
    srv.close()
  })
  return srv
}

const rpcFor = (port, timeout = 200, host = '127.0.0.1') => createCgminerRpc({ tcpOpts: { host, port }, timeout, delay: 0 })

test('a request writes the command and resolves to the reply the miner closes on', async (t) => {
  const srv = await server(t, 'OK')
  const rpc = rpcFor(srv.address().port)
  t.is(await rpc.request('summary'), 'OK:summary')
  t.is(await rpc.request('estats'), 'OK:estats', 'one connection per request')
  t.is(srv.connections, 2)
})

test('a miner that closes without a reply fails that request only', async (t) => {
  let n = 0
  const srv = net.createServer((socket) => socket.once('data', () => socket.end(n++ === 0 ? '' : 'OK')))
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.teardown(() => srv.close())
  const rpc = rpcFor(srv.address().port)
  const [first, second] = await Promise.allSettled([rpc.request('bogus'), rpc.request('summary')])
  t.is(first.reason.message, 'ERR_MINER_READ_FAILED: empty reply', 'the miner answered: not an unreachable error')
  t.is(second.value, 'OK', 'the request queued behind it still reaches the miner')
})

test('a miner that accepts and never answers fails the request within timeout', async (t) => {
  const srv = await server(t, null)
  const rpc = rpcFor(srv.address().port)
  const started = Date.now()
  await t.exception(rpc.request('summary'), /no answer within 200 ms/)
  t.ok(Date.now() - started < 600, `failed in ${Date.now() - started} ms`)
})

test('a connect to a host that never answers ends within timeout', async (t) => {
  // 10.255.255.1 drops the SYN on most networks; one that rejects it at
  // once fails even sooner, so either way the bound holds.
  const rpc = rpcFor(4028, 200, '10.255.255.1')
  const started = Date.now()
  await t.exception(rpc.request('summary'))
  t.ok(Date.now() - started < 600, `failed in ${Date.now() - started} ms`)
})

test('a refused connect fails with the socket error', async (t) => {
  const srv = await server(t, 'OK')
  const port = srv.address().port
  srv.close()
  await once(srv, 'close')
  await t.exception(rpcFor(port).request('summary'), /ECONNREFUSED/)
})

test('a transport failure fails the requests queued behind it at once', async (t) => {
  const srv = await server(t, null)
  const rpc = rpcFor(srv.address().port)
  const started = Date.now()
  const results = await Promise.allSettled(['version', 'summary', 'estats', 'pools'].map((cmd) => rpc.request(cmd)))
  t.ok(results.every((r) => r.status === 'rejected' && /no answer within 200 ms/.test(r.reason.message)))
  t.ok(Date.now() - started < 600, `four requests failed in ${Date.now() - started} ms, one timeout`)
  t.is(srv.connections, 1, 'only the first request reached the miner')

  srv.removeAllListeners('connection')
  srv.on('connection', (socket) => socket.once('data', () => socket.end('back')))
  t.is(await rpc.request('summary'), 'back', 'the next request tries the miner again')
})

test('a connection the miner resets mid-reply fails that request only', async (t) => {
  let n = 0
  const srv = net.createServer((socket) => socket.once('data', () => {
    if (n++ > 0) return socket.end('OK')
    socket.write('part')
    socket.resetAndDestroy()
  }))
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  t.teardown(() => srv.close())
  const rpc = rpcFor(srv.address().port)
  const [first, second] = await Promise.allSettled([rpc.request('version'), rpc.request('summary')])
  t.is(first.status, 'rejected', 'the reset request fails')
  t.alike(second, { status: 'fulfilled', value: 'OK' }, 'the one queued behind it is still sent')
})

test('stop() fails what is still queued', async (t) => {
  const srv = await server(t, null)
  const rpc = rpcFor(srv.address().port)
  const first = rpc.request('summary')
  const queued = rpc.request('estats')
  await rpc.stop()
  await t.exception(queued, /client stopped/)
  await t.exception(first, /no answer within/)
  const before = srv.connections
  await t.exception(rpc.request('pools'), /client stopped/, 'and refuses every request after it')
  t.is(srv.connections, before, 'without opening a socket')
})

test('a connect that gets no answer fails at connectTimeout, a slow reply keeps all of timeout', async (t) => {
  // A socket that never connects, whatever the host's network does with an unroutable address.
  const connect = net.connect
  net.connect = () => new net.Socket()
  t.teardown(() => { net.connect = connect })
  const dead = createCgminerRpc({ tcpOpts: { host: '10.255.255.1', port: 4028 }, timeout: 5000, connectTimeout: 150, delay: 0 })
  const started = Date.now()
  await t.exception(dead.request('summary'), /no connection within 150 ms/)
  t.ok(Date.now() - started < 1000, `failed in ${Date.now() - started} ms, not the 5 s timeout`)
  net.connect = connect

  const srv = net.createServer((socket) => socket.once('data', () => setTimeout(() => socket.end('late'), 300)))
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  t.teardown(() => srv.close())
  const slow = createCgminerRpc({ tcpOpts: { host: '127.0.0.1', port: srv.address().port }, timeout: 2000, connectTimeout: 100, delay: 0 })
  t.is(await slow.request('summary'), 'late', 'a reply slower than connectTimeout still arrives')
})
