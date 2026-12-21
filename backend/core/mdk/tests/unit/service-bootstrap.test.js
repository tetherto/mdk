'use strict'

const test = require('brittle')
const fs = require('fs')
const os = require('os')
const path = require('path')
const {
  resolveRepoRoot,
  ensureConfigFromExamples,
  resolveWorkerBoot,
  resolveWorkerModel,
  workerBootSpec
} = require('../../utils/service-bootstrap')

const realRepoRoot = path.join(__dirname, '..', '..', '..', '..', '..')

test('resolveRepoRoot takes the checkout from MDK_REPO_ROOT only', (t) => {
  t.is(resolveRepoRoot({ MDK_REPO_ROOT: realRepoRoot }), path.resolve(realRepoRoot))
  t.exception(() => resolveRepoRoot({}), /ERR_MDK_REPO_ROOT_REQUIRED/, 'no upward search when unset')
  t.exception(() => resolveRepoRoot({ MDK_REPO_ROOT: ' ' }), /ERR_MDK_REPO_ROOT_REQUIRED/)
})

test('runWorker refuses to run without an explicit checkout', async (t) => {
  const { runWorker } = require('../../utils/service-bootstrap')
  await t.exception(runWorker(), /ERR_MDK_REPO_ROOT_REQUIRED/)
})

test('main requires MDK_REPO_ROOT for a worker', async (t) => {
  const { main } = require('../../utils/service-bootstrap')
  const prev = { SERVICE: process.env.SERVICE, MDK_REPO_ROOT: process.env.MDK_REPO_ROOT }
  t.teardown(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })
  process.env.SERVICE = 'worker'
  delete process.env.MDK_REPO_ROOT
  await t.exception(main(), /ERR_MDK_REPO_ROOT_REQUIRED/)
})

test('resolveWorkerModel matches TYPE case-insensitively with _ and - alike, and rejects unknown models', (t) => {
  const spec = { models: { 'D40-M56': 'd40-m56', B23: 'b23' } }
  t.is(resolveWorkerModel(spec, 'd40_m56'), 'd40-m56')
  t.is(resolveWorkerModel(spec, 'b23'), 'b23')
  t.is(resolveWorkerModel(spec, 'nope'), null)
  t.is(resolveWorkerModel(spec, 'constructor'), null)
})

test('workerBootSpec: a boot.models key replaces the modelsSupported entry it matches, so every spelling gets one id', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-boot-spec-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'mdk-contract.json'), JSON.stringify({
    metadata: { deviceFamily: 'container', modelsSupported: ['D40-M56', 'D40-M30', 'IMM'] },
    boot: { models: { D40_M56: 'm56', IMMERSION: 'immersion' } }
  }))
  const spec = workerBootSpec('@your-org/mdk-worker-bitdeer', dir)
  t.alike(spec.models, { D40_M56: 'm56', 'D40-M30': 'd40-m30', IMM: 'imm', IMMERSION: 'immersion' })
  for (const type of ['D40_M56', 'D40-M56', 'd40_m56', 'd40-m56']) t.is(resolveWorkerModel(spec, type), 'm56', type)
  t.is(resolveWorkerModel(spec, 'imm'), 'imm')
  t.is(resolveWorkerModel(spec, 'immersion'), 'immersion')
})

test('workerBootSpec reads the boot block and derives defaults from the package name', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-boot-spec-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'mdk-contract.json'), JSON.stringify({ metadata: { deviceFamily: 'miner', modelsSupported: ['M60S'] } }))
  const spec = workerBootSpec('whatsminer-mdk-worker', dir)
  t.is(spec.prefix, 'whatsminer')
  t.alike(spec.models, { M60S: 'm60s' })
  fs.writeFileSync(path.join(dir, 'mdk-contract.json'), JSON.stringify({ metadata: { deviceFamily: 'minerpool', modelsSupported: [] }, boot: { workerIdPrefix: 'pool-x', models: { A: 'a' } } }))
  const pool = workerBootSpec('@your-org/mdk-worker-x', dir)
  t.is(pool.prefix, 'pool-x')
  t.ok(pool.pool)
  t.alike(pool.models, { A: 'a' })
  t.exception(() => workerBootSpec('@your-org/none', path.join(dir, 'missing')), /ERR_MDK_WORKER_CONTRACT_MISSING/)
})

test('ensureConfigFromExamples is a no-op when the dir does not exist', (t) => {
  const missing = path.join(os.tmpdir(), 'mdk-does-not-exist-' + Date.now())
  ensureConfigFromExamples(missing) // should not throw
  t.pass()
})

test('ensureConfigFromExamples copies .example files that are missing, recursing into subdirs, and skips existing ones', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-config-examples-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))

  fs.writeFileSync(path.join(dir, 'common.json.example'), '{"a":1}')
  fs.writeFileSync(path.join(dir, 'existing.json.example'), '{"b":2}')
  fs.writeFileSync(path.join(dir, 'existing.json'), '{"already":"here"}')
  fs.mkdirSync(path.join(dir, 'facs'))
  fs.writeFileSync(path.join(dir, 'facs', 'nested.json.example'), '{"c":3}')

  ensureConfigFromExamples(dir)

  t.ok(fs.existsSync(path.join(dir, 'common.json')), 'missing dest created from example')
  t.is(fs.readFileSync(path.join(dir, 'common.json'), 'utf8'), '{"a":1}')
  t.is(fs.readFileSync(path.join(dir, 'existing.json'), 'utf8'), '{"already":"here"}', 'existing dest left untouched')
  t.ok(fs.existsSync(path.join(dir, 'facs', 'nested.json')), 'recurses into subdirectories')
})

test('resolveWorkerBoot throws for something that is not a resolvable worker package', (t) => {
  t.exception(() => resolveWorkerBoot('nope-not-a-worker'), /ERR_MDK_WORKER_UNKNOWN/)
  t.exception(() => resolveWorkerBoot('constructor'), /ERR_MDK_WORKER_UNKNOWN/)
  t.exception(() => resolveWorkerBoot('../../etc'), /ERR_MDK_WORKER_UNKNOWN/)
  t.exception(() => resolveWorkerBoot('miner-avalon'), /ERR_MDK_WORKER_UNKNOWN/, 'the old family keys are gone')
})

test('resolveWorkerBoot hosts a directory-loaded package on WorkerRuntimeV2 with the given devices', async (t) => {
  const ctor = []
  const load = (name) => {
    t.is(name, '@tetherto/mdk-worker')
    return {
      WorkerRuntimeV2: class {
        constructor (dir, opts) { ctor.push({ dir, opts }) }
        async start () { this.started = true }
        async stop () { this.stopped = true }
      }
    }
  }
  const pkgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-boot-pkg-'))
  t.teardown(() => fs.rmSync(pkgDir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(pkgDir, 'mdk-contract.json'), JSON.stringify({ metadata: { deviceFamily: 'miner', modelsSupported: ['A1346'] } }))
  load.resolve = (request) => {
    t.is(request, '@your-org/mdk-worker-avalon/package.json')
    return path.join(pkgDir, 'package.json')
  }
  const { spec, factory } = resolveWorkerBoot('@your-org/mdk-worker-avalon', load)
  t.is(spec.prefix, 'avalon')
  t.alike(spec.models, { A1346: 'a1346' })
  const devices = [{ deviceId: 'AV-1', config: { address: '10.0.0.5', port: 4028, password: 'x' } }]
  const handle = await factory({ workerId: 'avalon-a1346-r1', storeDir: '/data', model: 'a1346', allowedKeys: ['k'], devices, env: { A: '1' } })
  t.is(ctor[0].dir, pkgDir)
  t.alike(ctor[0].opts.devices, devices)
  t.alike(ctor[0].opts.config, { model: 'a1346' })
  t.alike(ctor[0].opts.env, { A: '1' })
  t.alike(ctor[0].opts.allowedKeys, ['k'])
  t.ok(handle.runtime.started)
  await handle.stop()
  t.ok(handle.runtime.stopped)
})

test('resolveWorkerBoot passes writeActions to WorkerRuntimeV2 in its config, beside the model', async (t) => {
  const ctor = []
  const load = () => ({
    WorkerRuntimeV2: class {
      constructor (dir, opts) { ctor.push(opts) }
      async start () {}
      async stop () {}
    }
  })
  const pkgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-boot-pkg-'))
  t.teardown(() => fs.rmSync(pkgDir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(pkgDir, 'mdk-contract.json'), JSON.stringify({ metadata: { deviceFamily: 'miner', modelsSupported: ['A1346'] } }))
  load.resolve = () => path.join(pkgDir, 'package.json')
  const { factory } = resolveWorkerBoot('@your-org/mdk-worker-avalon', load)
  const devices = [{ deviceId: 'AV-1', config: {} }]
  await factory({ workerId: 'w', storeDir: '/data', model: 'a1346', allowedKeys: ['k'], devices, writeActions: { reboot: 2 } })
  await factory({ workerId: 'w', storeDir: '/data', model: 'a1346', allowedKeys: ['k'], devices, writeActions: null })
  t.alike(ctor[0].config, { model: 'a1346', writeActions: { reboot: 2 } })
  t.alike(ctor[1].config, { model: 'a1346' }, 'unset leaves config as it was')
})

test('parseWorkerWriteActions reads MDK_WORKER_WRITE_ACTIONS as a JSON object', (t) => {
  const { parseWorkerWriteActions } = require('../../utils/service-bootstrap')
  t.is(parseWorkerWriteActions({}), null)
  t.alike(parseWorkerWriteActions({ MDK_WORKER_WRITE_ACTIONS: '{"reboot":2}' }), { reboot: 2 })
  t.exception(() => parseWorkerWriteActions({ MDK_WORKER_WRITE_ACTIONS: 'nope' }), /ERR_MDK_WORKER_WRITE_ACTIONS_INVALID/)
  t.exception(() => parseWorkerWriteActions({ MDK_WORKER_WRITE_ACTIONS: '[["reboot",2]]' }), /ERR_MDK_WORKER_WRITE_ACTIONS_INVALID: expected a JSON object/)
  t.exception(() => parseWorkerWriteActions({ MDK_WORKER_WRITE_ACTIONS: 'null' }), /ERR_MDK_WORKER_WRITE_ACTIONS_INVALID/)
})

test('parseWorkerDevices reads the mdk.yaml devices shape from env or a file', (t) => {
  const { parseWorkerDevices, parseWorkerEnv, parseWorkerMetadataSchema } = require('../../utils/service-bootstrap')
  t.exception(() => parseWorkerDevices({}), /ERR_MDK_WORKER_DEVICES_REQUIRED/)
  t.exception(() => parseWorkerDevices({ MDK_WORKER_DEVICES: 'nope' }), /ERR_MDK_WORKER_DEVICES_INVALID/)
  t.exception(() => parseWorkerDevices({ MDK_WORKER_DEVICES: '[]' }), /ERR_MDK_WORKER_DEVICES_INVALID/)
  t.exception(() => parseWorkerDevices({ MDK_WORKER_DEVICES: '[{"opts":{}}]' }), /device 0 has no id/)
  t.alike(
    parseWorkerDevices({ MDK_WORKER_DEVICES: '[{"id":"a","opts":{"port":1},"metadata":{"container":"c"},"info":{"row":"r"}},{"deviceId":"b","config":{"port":2}}]' }),
    [{ deviceId: 'a', config: { port: 1 }, metadata: { container: 'c' }, info: { row: 'r' } }, { deviceId: 'b', config: { port: 2 } }]
  )
  const fs = require('fs')
  const os = require('os')
  const path = require('path')
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-devices-')), 'devices.json')
  fs.writeFileSync(file, '[{"id":"f","opts":{"port":3}}]')
  t.alike(parseWorkerDevices({ MDK_WORKER_DEVICES_FILE: file }), [{ deviceId: 'f', config: { port: 3 } }])
  t.alike(parseWorkerEnv({}), {})
  t.alike(parseWorkerEnv({ MDK_WORKER_ENV: '{"F2POOL_API_SECRET":"s"}' }), { F2POOL_API_SECRET: 's' })
  t.exception(() => parseWorkerEnv({ MDK_WORKER_ENV: '[1]' }), /ERR_MDK_WORKER_ENV_INVALID/)
  t.is(parseWorkerMetadataSchema({}), null)
  t.alike(parseWorkerMetadataSchema({ MDK_WORKER_METADATA_SCHEMA: '{"container":{"type":"string"}}' }), { container: { type: 'string' } })
  t.exception(() => parseWorkerMetadataSchema({ MDK_WORKER_METADATA_SCHEMA: '[1]' }), /ERR_MDK_WORKER_METADATA_SCHEMA_INVALID/)
  t.exception(() => parseWorkerMetadataSchema({ MDK_WORKER_METADATA_SCHEMA: 'nope' }), /ERR_MDK_WORKER_METADATA_SCHEMA_INVALID/)

  // The wrapped shapes startServices writes.
  const wrapped = path.join(path.dirname(file), 'wrapped.devices.json')
  fs.writeFileSync(wrapped, '{"_generated":"x","devices":[{"id":"w","opts":{"port":4}}]}')
  t.alike(parseWorkerDevices({ MDK_WORKER_DEVICES_FILE: wrapped }), [{ deviceId: 'w', config: { port: 4 } }])
  const envFile = path.join(path.dirname(file), 'wrapped.env.json')
  fs.writeFileSync(envFile, '{"_generated":"x","env":{"F2POOL_API_SECRET":"f"}}')
  t.alike(parseWorkerEnv({ MDK_WORKER_ENV_FILE: envFile }), { F2POOL_API_SECRET: 'f' })
  fs.writeFileSync(envFile, '{"PLAIN":"1"}')
  t.alike(parseWorkerEnv({ MDK_WORKER_ENV_FILE: envFile }), { PLAIN: '1' }, 'an unwrapped env file is read as is')
  t.alike(parseWorkerEnv({ MDK_WORKER_ENV: '{"A":"inline"}', MDK_WORKER_ENV_FILE: envFile }), { A: 'inline' }, 'inline wins')
  fs.writeFileSync(envFile, '{"_generated":"x"}')
  t.exception(() => parseWorkerEnv({ MDK_WORKER_ENV_FILE: envFile }), /ERR_MDK_WORKER_ENV_INVALID/)
})

test('resolveWorkerBoot reads every in-repo Worker package from its own contract', (t) => {
  const { resolveWorkerBoot } = require('../../utils/service-bootstrap')
  for (const w of ['@tetherto/mdk-worker-avalon', '@tetherto/mdk-worker-abb', '@tetherto/mdk-worker-satec', '@tetherto/mdk-worker-schneider', '@tetherto/mdk-worker-f2pool']) {
    const { spec } = resolveWorkerBoot(w)
    t.is(spec.pkg, w)
    t.ok(typeof spec.prefix === 'string' && spec.prefix, `${w} has a worker-id prefix`)
  }
  t.exception(() => resolveWorkerBoot('nope'), /ERR_MDK_WORKER_UNKNOWN/)
})

test('resolveWorkerTrust - env keys and the explicit allow-all opt-in', (t) => {
  const { resolveWorkerTrust } = require('../../utils/service-bootstrap')
  const key = 'ab'.repeat(32)
  const res = resolveWorkerTrust({ MDK_WORKER_ALLOWED_KEYS: ` ${key} ,` })
  t.ok(res.allowedKeys.includes(key))
  t.is(res.allowAll, false)
  t.is(resolveWorkerTrust({ MDK_WORKER_ALLOW_ALL: '1' }).allowAll, true)
})

test('the shipped bootstrap never walks up the tree or requires by checkout path', (t) => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'utils', 'service-bootstrap.js'), 'utf8')
  t.absent(/findRepoRoot|path\.dirname\(dir\)/.test(src), 'no upward search')
  t.absent(/require\(path\.join/.test(src), 'no require of a computed checkout path')
})

test('resolveDht - MDK_DHT_BOOTSTRAP / MDK_DHT_HOST, refusing public bootstrap nodes', (t) => {
  const { resolveDht } = require('../../utils/service-bootstrap')
  t.alike(resolveDht({}), {}, 'unset: the public DHT')
  t.alike(resolveDht({ MDK_DHT_BOOTSTRAP: '172.31.249.2:49737', MDK_DHT_HOST: '172.31.249.11' }), {
    bootstrap: ['172.31.249.2:49737'],
    dhtHost: '172.31.249.11'
  })
  t.exception(() => resolveDht({ MDK_DHT_BOOTSTRAP: 'node3.hyperdht.org:49737' }), /ERR_MDK_DHT_BOOTSTRAP_PUBLIC/)
})

test('gatewayArgs - the DHT settings reach the spawned gateway as ctx flags', (t) => {
  const { gatewayArgs } = require('../../utils/service-bootstrap')
  t.alike(gatewayArgs({ env: 'production', port: 3000 }), ['--wtype', 'wrk-node-http', '--env', 'production', '--port', '3000'])
  t.alike(
    gatewayArgs({ env: 'development', port: 3000, dht: { bootstrap: ['127.0.0.1:49737', '127.0.0.1:49738'], dhtHost: '127.0.0.1' } }).slice(6),
    ['--kernelBootstrap', '127.0.0.1:49737,127.0.0.1:49738', '--kernelDhtHost', '127.0.0.1']
  )
})

// ─── Hardening ────────────────────────────────────────────────

function tmp (t, prefix = 'mdk-core-hardening-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('a malformed device list or env never echoes its content in the error', (t) => {
  const { parseWorkerDevices, parseWorkerEnv, parseWorkerMetadataSchema } = require('../../utils/service-bootstrap')
  const secret = '{"S": supersecret-pool-key'
  for (const [fn, env, code] of [
    [parseWorkerDevices, { MDK_WORKER_DEVICES: secret }, 'ERR_MDK_WORKER_DEVICES_INVALID'],
    [parseWorkerEnv, { MDK_WORKER_ENV: secret }, 'ERR_MDK_WORKER_ENV_INVALID'],
    [parseWorkerMetadataSchema, { MDK_WORKER_METADATA_SCHEMA: secret }, 'ERR_MDK_WORKER_METADATA_SCHEMA_INVALID']
  ]) {
    let message = ''
    try { fn(env) } catch (err) { message = err.message }
    t.ok(message.startsWith(`${code}: not valid JSON`), message)
    t.absent(message.includes('supersecret'), `${code} leaks nothing of the input`)
  }
})

test('resolveKernelTopic writes one topic, owner-only, and every caller agrees on it', { skip: process.platform === 'win32' }, (t) => {
  const { resolveKernelTopic } = require('../../utils/service-bootstrap')
  const root = path.join(tmp(t), '.mdk')
  fs.mkdirSync(root, { mode: 0o755 })
  fs.chmodSync(root, 0o755)
  const file = path.join(root, '.dht-topic')

  const first = resolveKernelTopic(file)
  t.ok(/^[0-9a-f]{64}$/.test(first))
  t.is(fs.statSync(root).mode & 0o777, 0o700, 'the data dir is tightened')
  t.is(fs.statSync(file).mode & 0o777, 0o600)
  t.is(resolveKernelTopic(file), first, 'a later caller reads the same topic')
  t.alike(fs.readdirSync(root), ['.dht-topic'], 'no temp file is left behind')

  fs.writeFileSync(file, 'not a topic')
  t.exception(() => resolveKernelTopic(file), /ERR_MDK_TOPIC_FILE_INVALID/)
})

test('runWorker refuses a RACK that would leave the data dir', async (t) => {
  const { runWorker } = require('../../utils/service-bootstrap')
  const prev = { WORKER: process.env.WORKER, RACK: process.env.RACK }
  t.teardown(() => { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } })
  process.env.WORKER = '@tetherto/mdk-worker-avalon'
  process.env.RACK = '../../outside'
  await t.exception(runWorker(realRepoRoot), /ERR_MDK_WORKER_ENV: RACK "..\/..\/outside"/)
})

test('gatewayServiceRoot seeds a site-local gateway root and leaves the package alone', (t) => {
  const { gatewayServiceRoot, gatewayPackageDir } = require('../../utils/service-bootstrap')
  const site = tmp(t)
  const pkgConfig = path.join(gatewayPackageDir(), 'config')
  const before = fs.readdirSync(pkgConfig).sort()

  const root = gatewayServiceRoot(site, {})
  t.is(root, path.join(site, 'mdk', 'gateway'))
  t.ok(fs.existsSync(path.join(root, 'config', 'common.json')), 'common.json seeded from the example')
  t.ok(fs.existsSync(path.join(root, 'config', 'facs', 'net.config.json')), 'facs seeded too')
  t.ok(fs.readFileSync(path.join(root, 'workers', 'http.node.wrk.js'), 'utf8').includes('http.node.wrk'), 'worker stub points at the package')
  t.alike(fs.readdirSync(pkgConfig).sort(), before, 'nothing written into the installed package')

  t.is(gatewayServiceRoot(site, { MDK_GATEWAY_ROOT: path.join(site, 'gw') }), path.join(site, 'gw'))
})

test('gatewayArgs passes the site-local serviceRoot', (t) => {
  const { gatewayArgs } = require('../../utils/service-bootstrap')
  const args = gatewayArgs({ env: 'production', port: 3000, serviceRoot: '/srv/site/mdk/gateway' })
  t.alike(args.slice(6, 8), ['--serviceRoot', '/srv/site/mdk/gateway'])
})
