'use strict'

const test = require('brittle')
const crypto = require('crypto')
const { resolveAuthority } = require('../../../workers/http.node.wrk')

const keyPair = () => null

test('resolveAuthority - an authority given in ctx is used as is', (t) => {
  const given = { kind: 'custom' }
  t.is(resolveAuthority({ authority: given, kernel: { identity: {}, rbac: {} } }, keyPair), given)
})

test('resolveAuthority - an in-process Kernel gives a local authority', (t) => {
  const authority = resolveAuthority({ kernel: { identity: {}, rbac: {} } }, keyPair)
  t.is(authority.kind, 'local')
})

test('resolveAuthority - a Kernel key and the Gateway credential give a remote authority', async (t) => {
  // The client connects on first use, so nothing here reaches a network.
  const { privateKey } = crypto.generateKeyPairSync('ed25519')
  const authority = resolveAuthority({
    kernelKey: 'ab'.repeat(32),
    gatewayCredential: { name: 'gateway', privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }) }
  }, keyPair)
  t.is(authority.kind, 'remote')
  await authority.close()
})

test('resolveAuthority - none without a Kernel, or with a Kernel key but no credential', (t) => {
  t.is(resolveAuthority({}, keyPair), null)
  t.is(resolveAuthority({ kernel: {} }, keyPair), null, 'a Kernel without an issuer and policy')
  t.is(resolveAuthority({ kernelKey: 'ab'.repeat(32) }, keyPair), null)
})

test('assertAppsAreGuarded - mounted apps need an authority, an authVerifier or an explicit opt-out', (t) => {
  const { assertAppsAreGuarded } = require('../../../workers/http.node.wrk')
  const apps = [{ name: 'ops' }]
  const none = { authVerifier: null, allowUnauthenticated: false }

  t.exception(() => assertAppsAreGuarded(apps, {}, none), /ERR_GATEWAY_AUTH_REQUIRED: 1 app\(s\) are mounted but nothing checks their callers\. Pass/)
  t.exception(() => assertAppsAreGuarded(apps, { kernelKey: 'a'.repeat(64) }, none),
    /A kernelKey was given without a gatewayCredential, so spec\.rbac is not enforced/, 'the silent downgrade is named')

  t.execution(() => assertAppsAreGuarded([], {}, none), 'no apps, nothing to guard')
  t.execution(() => assertAppsAreGuarded(apps, { authority: {} }, none))
  t.execution(() => assertAppsAreGuarded(apps, { kernelKey: 'a'.repeat(64), gatewayCredential: { name: 'g', privateKey: 'k' } }, none))
  t.execution(() => assertAppsAreGuarded(apps, { kernel: { identity: {}, rbac: {} } }, none))
  t.execution(() => assertAppsAreGuarded(apps, {}, { authVerifier: async () => ({}), allowUnauthenticated: false }))
  t.execution(() => assertAppsAreGuarded(apps, {}, { authVerifier: null, allowUnauthenticated: true }), 'an explicit local-test opt-out')
})

test('resolveSecurityOptions - allowUnauthenticated is off unless set', (t) => {
  const { resolveSecurityOptions } = require('../../../workers/lib/security')
  t.is(resolveSecurityOptions({}, {}).allowUnauthenticated, false)
  t.is(resolveSecurityOptions({}, { allowUnauthenticated: true }).allowUnauthenticated, true)
  t.is(resolveSecurityOptions({ allowUnauthenticated: 'true' }, {}).allowUnauthenticated, true, 'the CLI string')
  t.is(resolveSecurityOptions({}, { allowUnauthenticated: 'yes' }).allowUnauthenticated, false)
})

test('onGatewayReady - queued until the Gateway serves, then run at once; errors are logged', async (t) => {
  const WrkServerHttp = require('../../../workers/http.node.wrk')
  const wrk = Object.create(WrkServerHttp.prototype)
  Object.assign(wrk, { conf: {}, _gatewayReady: false, _readyWaiters: [] })
  const ran = []
  wrk.onGatewayReady(() => ran.push('early'))
  wrk.onGatewayReady(() => { throw new Error('plugin bug') })
  t.alike(ran, [], 'nothing runs before the listener is up')

  wrk._gatewayReady = true
  for (const fn of wrk._readyWaiters.splice(0)) wrk._runReady(fn)
  wrk.onGatewayReady(() => ran.push('late'))
  await new Promise((resolve) => setImmediate(resolve))
  t.alike(ran, ['early', 'late'])
  t.exception(() => wrk.onGatewayReady('nope'), /ERR_GATEWAY_ON_READY_INVALID/)

  // The plugin context's onReady now reaches a real method.
  const { buildPluginContext } = require('../../../workers/lib/plugin-gateway')
  const { context } = buildPluginContext(wrk, '/plugins/thing')
  context.onReady(() => ran.push('via-context'))
  await new Promise((resolve) => setImmediate(resolve))
  t.is(ran[2], 'via-context')
})
