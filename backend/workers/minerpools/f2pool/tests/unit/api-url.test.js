'use strict'

const test = require('brittle')
const { resolveApiUrl, isLoopback, DEFAULT_API_URL } = require('../../src/api-url')

test('resolveApiUrl - an explicit apiUrl wins, the device one ahead of the Worker one', (t) => {
  t.is(resolveApiUrl({ apiUrl: 'https://pool.example/api', port: 8000 }, { apiUrl: 'https://other' }), 'https://pool.example/api')
  t.is(resolveApiUrl({ port: 8000, host: '10.0.0.5' }, { apiUrl: 'https://worker.example' }), 'https://worker.example',
    'an explicit Worker-level apiUrl is used as given, even with a non-loopback host')
  t.is(resolveApiUrl({ apiUrl: 'http://10.0.0.5:9000' }), 'http://10.0.0.5:9000', 'an explicit http URL is the operator\'s choice')
})

test('resolveApiUrl - with no apiUrl and no port, the public F2Pool API', (t) => {
  t.is(resolveApiUrl({}), DEFAULT_API_URL)
  t.is(DEFAULT_API_URL, 'https://api.f2pool.com')
})

test('resolveApiUrl - a port builds the local simulator URL on loopback', (t) => {
  t.is(resolveApiUrl({ port: 8061 }), 'http://127.0.0.1:8061')
  t.is(resolveApiUrl({ host: 'localhost', port: 8061 }), 'http://localhost:8061')
  t.is(resolveApiUrl({ address: '127.0.0.2', port: 8061 }), 'http://127.0.0.2:8061')
  t.is(resolveApiUrl({ host: '::1', port: 8061 }), 'http://[::1]:8061')
})

test('resolveApiUrl - a port on a non-loopback host is refused: it would send the secret in plain HTTP', (t) => {
  t.exception(() => resolveApiUrl({ host: '10.0.0.5', port: 8061 }), /ERR_API_URL_INSECURE: host "10\.0\.0\.5" is not loopback.*set apiUrl/)
  t.exception(() => resolveApiUrl({ host: 'f2pool-mock', port: 8061 }), /host "f2pool-mock"/, 'a container service name is named back')
  t.exception(() => resolveApiUrl({ address: 'pool.lan', port: 8061 }), /ERR_API_URL_INSECURE/)
  t.exception(() => resolveApiUrl({ host: '0.0.0.0', port: 8061 }), /ERR_API_URL_INSECURE/)
})

test('isLoopback', (t) => {
  for (const h of ['127.0.0.1', '127.1.2.3', 'localhost', 'LOCALHOST', '::1', '[::1]']) t.ok(isLoopback(h), h)
  for (const h of ['10.0.0.1', '0.0.0.0', '128.0.0.1', 'example.com', '127.0.0.1.evil.com']) t.absent(isLoopback(h), h)
})
