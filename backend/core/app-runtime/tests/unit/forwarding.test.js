'use strict'

const test = require('brittle')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { resolveAppTimeout, runtimeKey } = require('../../lib/forwarding')

test('resolveAppTimeout - defaults, accepts digit strings, and fails the boot on anything else', (t) => {
  t.is(resolveAppTimeout({}), 60000)
  t.is(resolveAppTimeout({ appTimeoutMs: 2500 }), 2500)
  t.is(resolveAppTimeout({ appTimeoutMs: '2500' }), 2500)
  for (const bad of ['60s', -1, 0, 1.5, true]) {
    t.exception(() => resolveAppTimeout({ appTimeoutMs: bad }), /ERR_GATEWAY_APP_TIMEOUT_INVALID/, String(bad))
  }
})

test('runtimeKey - reads the published runtime key, and answers 503 until there is one', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-runtime-key-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  const keyFile = path.join(dir, 'echo.key')
  const app = { name: 'echo', keyFile }

  let err = await runtimeKey(app).catch((e) => e)
  t.is(err.message, 'ERR_APP_RUNTIME_UNAVAILABLE: echo', 'no key file yet')
  t.is(err.statusCode, 503)

  fs.writeFileSync(keyFile, 'not-a-key')
  err = await runtimeKey(app).catch((e) => e)
  t.is(err.statusCode, 503, 'a malformed key is no key')

  fs.writeFileSync(keyFile, `${'ab'.repeat(32)}\n`)
  t.is(await runtimeKey(app), 'ab'.repeat(32), 'trimmed')
})
