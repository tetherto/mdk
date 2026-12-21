'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const test = require('brittle')
const { clientConfigFromProject, ADMIT_WAIT_MS } = require('../../lib/project-client')
const { readTrustedKeys, admitTrustedKeys, callerKeyPair, TRUSTED_KEYS_RESCAN_MS } = require('../../lib/local-discovery')

const KERNEL_KEY = 'ab'.repeat(32)
const PEM = '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----\n'
// Short enough to keep the suite fast; tests that measure the wait use it.
const WAIT = 200

// A project dir holding the state `mdk run` and `mdk sa add` leave behind;
// each entry of `files` is a path under the project dir and its content.
function project (t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-project-client-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  return dir
}

const credential = (name) => JSON.stringify({ name, publicKey: 'cd'.repeat(32), privateKeyPem: PEM, createdAt: '2026-11-25T00:00:00.000Z' })

function runProject (t, extra = {}) {
  return project(t, {
    '.mdk/kernel.key': `${KERNEL_KEY}\n`,
    '.mdk/network.json': '{"bootstrap":["127.0.0.1:49737"],"dhtHost":"127.0.0.1"}',
    '.mdk/credentials/agents/reader.json': credential('reader'),
    ...extra
  })
}

const trustedDir = (dir, state = '.mdk') => path.join(dir, state, 'trusted-keys')
const pubFile = (dir, caller = 'script') => path.join(trustedDir(dir), `script-${caller}.pub`)

async function timed (fn) {
  const started = Date.now()
  const value = await fn()
  return { value, ms: Date.now() - started }
}

test('clientConfigFromProject - a createMdkClient config for the stack the project ran', async (t) => {
  const dir = runProject(t)
  const config = await clientConfigFromProject(dir, { account: 'reader', admitWaitMs: WAIT })

  t.alike(Object.keys(config).sort(), ['kernelBootstrap', 'kernelCredential', 'kernelDhtHost', 'kernelKey', 'kernelKeyPair'])
  t.is(config.kernelKey, KERNEL_KEY)
  t.alike(config.kernelBootstrap, ['127.0.0.1:49737'])
  t.is(config.kernelDhtHost, '127.0.0.1')
  t.alike(config.kernelCredential, { name: 'reader', privateKey: PEM }, 'privateKeyPem mapped to privateKey')
  t.is(config.kernelKeyPair.publicKey.length, 32)
  t.is(config.kernelKeyPair.secretKey.length, 64)
  t.alike(readTrustedKeys(trustedDir(dir)), [{ name: 'script-script', key: config.kernelKeyPair.publicKey.toString('hex') }])
  t.alike(callerKeyPair(path.join(dir, '.mdk', 'scripts', 'script', 'identity')).publicKey, config.kernelKeyPair.publicKey,
    'the seed lives where the CLI and MCP keep theirs: <name>/identity/seed')
})

test('clientConfigFromProject - the default wait covers the Kernel rescan', (t) => {
  t.ok(ADMIT_WAIT_MS > TRUSTED_KEYS_RESCAN_MS)
})

test('clientConfigFromProject - waits from when the key file was written, so a later run does not wait', async (t) => {
  const dir = runProject(t)
  const first = await timed(() => clientConfigFromProject(dir, { account: 'reader', admitWaitMs: WAIT }))
  t.ok(first.ms >= WAIT - 20, `a new key waits the window (${first.ms} ms)`)

  const again = await timed(() => clientConfigFromProject(dir, { account: 'reader', admitWaitMs: WAIT }))
  t.ok(again.ms < WAIT / 2, `a key published a window ago does not (${again.ms} ms)`)
  t.alike(again.value.kernelKeyPair.publicKey, first.value.kernelKeyPair.publicKey, 'the key pair persists across runs')
})

test('clientConfigFromProject - a key file another run wrote moments ago still waits out the rest', async (t) => {
  const dir = runProject(t)
  // An interrupted first run, or a second process with the same caller: the key is on disk but not yet admitted.
  const kp = callerKeyPair(path.join(dir, '.mdk', 'scripts', 'script', 'identity'))
  fs.mkdirSync(trustedDir(dir), { recursive: true, mode: 0o700 })
  fs.writeFileSync(pubFile(dir), kp.publicKey.toString('hex'), { mode: 0o600 })

  const { ms } = await timed(() => clientConfigFromProject(dir, { account: 'reader', admitWaitMs: WAIT }))
  t.ok(ms >= WAIT - 40, `waited the remainder (${ms} ms)`)
})

test('clientConfigFromProject - two first runs at once with the same caller share one key', async (t) => {
  const dir = runProject(t)
  const [a, b] = await Promise.all([
    clientConfigFromProject(dir, { account: 'reader', admitWaitMs: WAIT }),
    clientConfigFromProject(dir, { account: 'reader', admitWaitMs: WAIT })
  ])
  t.alike(a.kernelKeyPair.publicKey, b.kernelKeyPair.publicKey)
  t.is(readTrustedKeys(trustedDir(dir)).length, 1)
})

test('clientConfigFromProject - a deleted seed gives a new key, published and waited for again', async (t) => {
  const dir = runProject(t)
  const first = await clientConfigFromProject(dir, { account: 'reader', admitWaitMs: WAIT })
  await new Promise((resolve) => setTimeout(resolve, WAIT))
  fs.rmSync(path.join(dir, '.mdk', 'scripts', 'script', 'identity', 'seed'))

  const second = await timed(() => clientConfigFromProject(dir, { account: 'reader', admitWaitMs: WAIT }))
  t.unlike(second.value.kernelKeyPair.publicKey, first.kernelKeyPair.publicKey)
  t.alike(readTrustedKeys(trustedDir(dir)), [{ name: 'script-script', key: second.value.kernelKeyPair.publicKey.toString('hex') }])
  t.ok(second.ms >= WAIT - 20, `waited for the new key (${second.ms} ms)`)
})

test('clientConfigFromProject - resolves only after the Kernel has admitted a new key', async (t) => {
  const dir = runProject(t)
  // Without fs.watch, the Kernel's periodic rescan is the only way in: the slowest admission.
  const origWatch = fs.watch
  fs.watch = () => { throw new Error('watch unavailable') }
  const admitted = []
  const kernel = { getClientPublicKey: () => null, allowKey: (key) => admitted.push(key) }
  const rescanMs = 100
  const admitter = admitTrustedKeys(kernel, trustedDir(dir), { rescanMs })
  fs.watch = origWatch
  t.teardown(() => admitter.stop())

  // The default window is the rescan plus 1 s; the same margin over a 100 ms rescan.
  const config = await clientConfigFromProject(dir, { account: 'reader', admitWaitMs: rescanMs + 1000 })
  t.alike(admitted, [config.kernelKeyPair.publicKey.toString('hex')])
})

test('clientConfigFromProject - admitWaitMs 0 returns at once', async (t) => {
  const dir = runProject(t)
  const { ms } = await timed(() => clientConfigFromProject(dir, { account: 'reader', admitWaitMs: 0 }))
  t.ok(ms < 100, `${ms} ms`)
})

test('clientConfigFromProject - seed and key files are private', async (t) => {
  if (process.platform === 'win32') return t.pass('POSIX modes only')
  const dir = runProject(t)
  await clientConfigFromProject(dir, { account: 'reader', admitWaitMs: 0 })
  const mode = (p) => fs.statSync(p).mode & 0o777
  const identity = path.join(dir, '.mdk', 'scripts', 'script', 'identity')
  t.is(mode(path.join(identity, 'seed')), 0o600)
  t.is(mode(identity), 0o700)
  t.is(mode(path.join(dir, '.mdk', 'scripts', 'script')), 0o700)
  t.is(mode(pubFile(dir)), 0o600)
  t.is(mode(trustedDir(dir)), 0o700)
})

test('clientConfigFromProject - an unsafe key file is replaced; one that stays unsafe is an error', async (t) => {
  if (process.platform === 'win32') return t.pass('POSIX modes only')
  const dir = runProject(t)
  const kp = callerKeyPair(path.join(dir, '.mdk', 'scripts', 'script', 'identity'))
  fs.mkdirSync(trustedDir(dir), { recursive: true, mode: 0o700 })
  fs.writeFileSync(pubFile(dir), kp.publicKey.toString('hex'))
  fs.chmodSync(pubFile(dir), 0o666)

  await clientConfigFromProject(dir, { account: 'reader', admitWaitMs: 0 })
  t.is(fs.statSync(pubFile(dir)).mode & 0o777, 0o600, 'republished privately')

  // A publish the Kernel would still ignore, such as a file a umask or ACL leaves group-writable.
  fs.rmSync(pubFile(dir))
  const origRename = fs.renameSync
  fs.renameSync = (from, to) => { origRename(from, to); fs.chmodSync(to, 0o664) }
  t.teardown(() => { fs.renameSync = origRename })
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader', admitWaitMs: 0 }),
    /ERR_MDK_CALLER_KEY_NOT_PUBLISHED: .*group\/world-writable/)
})

test('clientConfigFromProject - each caller name gets its own key pair', async (t) => {
  const dir = runProject(t)
  const a = await clientConfigFromProject(dir, { account: 'reader', admitWaitMs: 0 })
  const b = await clientConfigFromProject(dir, { account: 'reader', caller: 'nightly-report', admitWaitMs: 0 })
  t.unlike(a.kernelKeyPair.publicKey, b.kernelKeyPair.publicKey)
  t.alike(readTrustedKeys(trustedDir(dir)).map((k) => k.name).sort(), ['script-nightly-report', 'script-script'])
})

test('clientConfigFromProject - an app account, or a credential file named by path', async (t) => {
  const dir = runProject(t, { '.mdk/credentials/apps/ops.json': credential('app:ops') })
  const app = await clientConfigFromProject(dir, { account: 'app:ops', admitWaitMs: 0 })
  t.alike(app.kernelCredential, { name: 'app:ops', privateKey: PEM })

  const rel = await clientConfigFromProject(dir, { credential: '.mdk/credentials/agents/reader.json', admitWaitMs: 0 })
  t.alike(rel.kernelCredential, { name: 'reader', privateKey: PEM }, 'relative to the project')
  const abs = await clientConfigFromProject(dir, { credential: path.join(dir, '.mdk', 'credentials', 'apps', 'ops.json'), admitWaitMs: 0 })
  t.alike(abs.kernelCredential, { name: 'app:ops', privateKey: PEM })
})

test('clientConfigFromProject - the public DHT: an empty or absent network file sets no DHT keys', async (t) => {
  for (const extra of [{ '.mdk/network.json': '{}' }, {}]) {
    const dir = runProject(t, extra)
    if (!extra['.mdk/network.json']) fs.rmSync(path.join(dir, '.mdk', 'network.json'))
    const config = await clientConfigFromProject(dir, { account: 'reader', admitWaitMs: 0 })
    t.absent('kernelBootstrap' in config)
    t.absent('kernelDhtHost' in config)
  }
})

test('clientConfigFromProject - stack reads a stack started with mdk run --file', async (t) => {
  const dir = runProject(t, {
    '.mdk/stacks/lab/kernel.key': 'cd'.repeat(32),
    '.mdk/stacks/lab/network.json': '{"bootstrap":["127.0.0.1:49800"],"dhtHost":"127.0.0.1"}',
    '.mdk/stacks/lab/credentials/agents/reader.json': credential('reader')
  })
  const config = await clientConfigFromProject(dir, { account: 'reader', stack: 'lab', admitWaitMs: 0 })
  t.is(config.kernelKey, 'cd'.repeat(32))
  t.alike(config.kernelBootstrap, ['127.0.0.1:49800'])
  t.is(readTrustedKeys(trustedDir(dir, '.mdk/stacks/lab')).length, 1, 'published to that stack')
  t.is(readTrustedKeys(trustedDir(dir)).length, 0, 'not to the default one')
  t.ok(fs.existsSync(path.join(dir, '.mdk', 'stacks', 'lab', 'scripts', 'script', 'identity', 'seed')))

  await t.exception(() => clientConfigFromProject(dir, { account: 'reader', stack: 'other', admitWaitMs: 0 }),
    /ERR_KERNEL_KEY_FILE_NOT_FOUND: .*mdk run --file other\.yaml/)
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader', stack: '..', admitWaitMs: 0 }), /ERR_MDK_STACK_NAME_INVALID/)
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader', stack: 'a/b', admitWaitMs: 0 }), /ERR_MDK_STACK_NAME_INVALID/)
})

test('clientConfigFromProject - only --file stacks ran: the error names them and the stack option', async (t) => {
  const dir = project(t, { '.mdk/stacks/lab/kernel.key': 'cd'.repeat(32), '.mdk/stacks/edge/kernel.key': 'cd'.repeat(32) })
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader' }), /ERR_KERNEL_KEY_FILE_NOT_FOUND: .*(edge, lab|lab, edge).*stack/)
})

test('clientConfigFromProject - a project that has not run yet', async (t) => {
  const dir = project(t, { 'mdk.yaml': 'kind: Stack\n' })
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader' }), /ERR_KERNEL_KEY_FILE_NOT_FOUND: .*start the stack with `mdk run` first/)
  await t.exception(() => clientConfigFromProject(dir, { credential: 'missing.json' }), /ERR_KERNEL_KEY_FILE_NOT_FOUND/)
  t.absent(fs.existsSync(path.join(dir, '.mdk')), 'nothing written')
})

test('clientConfigFromProject - a project dir that is not a directory', async (t) => {
  const dir = project(t, { 'file.txt': 'x' })
  await t.exception(() => clientConfigFromProject(path.join(dir, 'nope'), { account: 'reader' }), /ERR_MDK_PROJECT_DIR_NOT_FOUND/)
  await t.exception(() => clientConfigFromProject(path.join(dir, 'file.txt'), { account: 'reader' }), /ERR_MDK_PROJECT_DIR_NOT_FOUND/)
})

test('clientConfigFromProject - a Kernel key file that is not a key', async (t) => {
  const dir = runProject(t, { '.mdk/kernel.key': 'not-a-key' })
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader' }), /ERR_KERNEL_KEY_FILE_INVALID/)
})

test('clientConfigFromProject - a missing credential names the command that creates it', async (t) => {
  const dir = runProject(t)
  await t.exception(() => clientConfigFromProject(dir, { account: 'writer' }), /ERR_MDK_CREDENTIAL_NOT_FOUND: .*mdk sa add writer/)
  await t.exception(() => clientConfigFromProject(dir, { account: 'app:ops' }), /ERR_MDK_CREDENTIAL_NOT_FOUND: .*mdk add app/)
  await t.exception(() => clientConfigFromProject(dir, { credential: 'nope.json' }), /ERR_MDK_CREDENTIAL_NOT_FOUND: .*mdk sa add/)
  t.absent(fs.existsSync(trustedDir(dir)), 'nothing published')
})

test('clientConfigFromProject - a credential file it cannot use', async (t) => {
  await t.exception(
    () => clientConfigFromProject(runProject(t, { '.mdk/credentials/agents/reader.json': '{' }), { account: 'reader' }),
    /ERR_MDK_CREDENTIAL_INVALID/
  )
  await t.exception(
    () => clientConfigFromProject(runProject(t, { '.mdk/credentials/agents/reader.json': '{"name":"reader"}' }), { account: 'reader' }),
    /ERR_MDK_CREDENTIAL_INVALID: .*privateKeyPem/
  )
  await t.exception(
    () => clientConfigFromProject(runProject(t, { '.mdk/credentials/agents/reader.json': credential('writer') }), { account: 'reader' }),
    /ERR_MDK_CREDENTIAL_INVALID: .*"writer", not "reader"/
  )
})

test('clientConfigFromProject - a malformed credential keeps the key out of the error', async (t) => {
  // V8 quotes ~10 characters of input around a parse failure, so a file whose
  // syntax breaks just past the key would otherwise carry key bytes in the
  // message. The bad token sits one short field after privateKeyPem, which is
  // where that quoted window lands.
  const SECRET = 'MIIEvQIBADANBgkqhkiG9w0BAQEFZQRS'
  const broken = `{"name":"reader","privateKeyPem":"-----BEGIN PRIVATE KEY-----${SECRET}","a":@}`

  // The window is about ten characters wide, so what escapes is the key's tail
  // rather than the whole of it. Take that tail from the parse error itself:
  // hard-coding a longer run would quietly stop matching and pass for free.
  let raw = ''
  try { JSON.parse(broken) } catch (err) { raw = err.message }
  const leaked = SECRET.slice(-4)
  t.ok(raw.includes(leaked), `the raw parse error leaks "${leaked}", so this test has teeth`)

  await t.exception(
    () => clientConfigFromProject(runProject(t, { '.mdk/credentials/agents/reader.json': broken }), { account: 'reader' }),
    /ERR_MDK_CREDENTIAL_INVALID: .*is not JSON$/
  )
  try {
    await clientConfigFromProject(runProject(t, { '.mdk/credentials/agents/reader.json': broken }), { account: 'reader' })
    t.fail('a malformed credential was accepted')
  } catch (err) {
    t.absent(err.message.includes(leaked), 'no key material in the message')
  }
})

test('clientConfigFromProject - arguments it refuses', async (t) => {
  const dir = runProject(t)
  await t.exception(() => clientConfigFromProject('', { account: 'reader' }), /ERR_MDK_PROJECT_DIR_REQUIRED/)
  await t.exception(() => clientConfigFromProject(dir), /ERR_MDK_CREDENTIAL_REQUIRED/)
  await t.exception(() => clientConfigFromProject(dir, null), /ERR_MDK_CREDENTIAL_REQUIRED/)
  await t.exception(() => clientConfigFromProject(dir, 'reader'), /ERR_MDK_CREDENTIAL_REQUIRED/)
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader', credential: 'x.json' }), /ERR_MDK_CREDENTIAL_REQUIRED/)
  await t.exception(() => clientConfigFromProject(dir, { credential: 42 }), /ERR_MDK_CREDENTIAL_REQUIRED/)
  await t.exception(() => clientConfigFromProject(dir, { account: 42 }), /ERR_MDK_ACCOUNT_INVALID/)
  await t.exception(() => clientConfigFromProject(dir, { account: '../reader' }), /ERR_MDK_ACCOUNT_INVALID/)
  await t.exception(() => clientConfigFromProject(dir, { account: 'Reader' }), /ERR_MDK_ACCOUNT_INVALID/)
  const neverRan = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-project-client-'))
  t.teardown(() => fs.rmSync(neverRan, { recursive: true, force: true }))
  await t.exception(() => clientConfigFromProject(neverRan, { account: '../reader' }), /ERR_MDK_ACCOUNT_INVALID/, 'before the project is read')
  await t.exception(() => clientConfigFromProject(dir, {}), /ERR_MDK_CREDENTIAL_REQUIRED: pass \{ account \}/)
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader', credential: 'x.json' }), /ERR_MDK_CREDENTIAL_REQUIRED: pass only one/)
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader', caller: '..' }), /ERR_MDK_CALLER_NAME_INVALID/)
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader', caller: 'a/b' }), /ERR_MDK_CALLER_NAME_INVALID/)
  for (const admitWaitMs of [-1, NaN, Infinity, '100']) {
    await t.exception(() => clientConfigFromProject(dir, { account: 'reader', admitWaitMs }), /ERR_MDK_ADMIT_WAIT_INVALID/)
  }
})

test('clientConfigFromProject - a network file it cannot trust throws', async (t) => {
  const dir = runProject(t, { '.mdk/network.json': 'not json' })
  await t.exception(() => clientConfigFromProject(dir, { account: 'reader' }), /ERR_MDK_NETWORK_FILE_INVALID/)
  t.absent(fs.existsSync(trustedDir(dir)), 'nothing published')
})
