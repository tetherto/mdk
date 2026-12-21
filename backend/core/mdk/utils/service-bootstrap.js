'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { spawn } = require('child_process')

// Code is never located by walking up the directory tree: MDK packages are
// resolved by name (node_modules). MDK_REPO_ROOT names only the folder the
// config tree is created in, any writable folder: initialize() seeds it from
// the installed kernel and gateway packages. startServices writes it into the
// generated PM2/compose config.
function resolveRepoRoot (env = process.env) {
  const root = env.MDK_REPO_ROOT
  if (typeof root !== 'string' || !root.trim()) {
    throw new Error('ERR_MDK_REPO_ROOT_REQUIRED: set MDK_REPO_ROOT to a writable folder for the config tree (startServices({ repoRoot }) writes it into the generated PM2/compose config)')
  }
  return path.resolve(root)
}

// A rack names a path segment (data/<rack>) and part of the worker id.
const RACK_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

// JSON.parse's message quotes the input around the error ("{"S": supersecre"...
// is not valid JSON"), and these inputs hold device passwords and pool keys:
// only the position, when there is one, goes into the error.
function _jsonError (code, err) {
  const at = /position (\d+)/.exec(err && err.message)
  return new Error(`${code}: not valid JSON${at ? ` (at position ${at[1]})` : ''}`)
}

function _parseJson (raw, code) {
  try {
    return JSON.parse(raw)
  } catch (err) {
    throw _jsonError(code, err)
  }
}

// Creates `dir` owner-only, or tightens one this process owns that grants
// group or other access: worker stores hold the worker's RPC seed.
function _ensurePrivateDir (dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform === 'win32') return
  const st = fs.statSync(dir)
  if ((st.mode & 0o077) !== 0 && (typeof process.getuid !== 'function' || st.uid === process.getuid())) fs.chmodSync(dir, 0o700)
}

function gatewayPackageDir () {
  return path.dirname(require.resolve('@tetherto/mdk-gateway/package.json'))
}

// Copies each `<name>.example` under `dir` to `<name>` in `destDir` (default:
// beside it), recursing into subdirectories, unless that file exists.
function ensureConfigFromExamples (dir, destDir = dir) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      ensureConfigFromExamples(full, path.join(destDir, entry.name))
      continue
    }
    if (!entry.name.endsWith('.example')) continue
    const dest = path.join(destDir, entry.name.slice(0, -'.example'.length))
    if (fs.existsSync(dest)) continue
    fs.mkdirSync(destDir, { recursive: true })
    fs.copyFileSync(full, dest)
  }
}

// The gateway's own root for a site: config seeded from the gateway
// package's examples, a worker stub, and the gateway's runtime state, all
// under the site dir (`<cwd>/mdk/gateway`, or MDK_GATEWAY_ROOT) rather than
// inside the installed package, which may be read-only and is shared by every
// site using that install.
function gatewayServiceRoot (cwd = process.cwd(), env = process.env) {
  const root = env.MDK_GATEWAY_ROOT ? path.resolve(env.MDK_GATEWAY_ROOT) : path.join(cwd, 'mdk', 'gateway')
  const pkg = gatewayPackageDir()
  ensureConfigFromExamples(path.join(pkg, 'config'), path.join(root, 'config'))
  const stub = path.join(root, 'workers', 'http.node.wrk.js')
  const body = `'use strict'\nmodule.exports = require(${JSON.stringify(path.join(pkg, 'workers', 'http.node.wrk'))})\n`
  if (!fs.existsSync(stub) || fs.readFileSync(stub, 'utf8') !== body) {
    fs.mkdirSync(path.dirname(stub), { recursive: true })
    fs.writeFileSync(stub, body)
  }
  return root
}

// WORKER names the worker package (e.g. `@tetherto/mdk-worker-avalon`), resolved
// by name and hosted on WorkerRuntimeV2 with the device list from
// MDK_WORKER_DEVICES. Nothing about a vendor lives here: the package's
// mdk-contract.json says how it boots (see its `boot` block):
//   - a `minerpool` deviceFamily runs one logical pool per rack, with no model;
//   - otherwise TYPE (env) picks the model: a key of `boot.models`, else one of
//     `metadata.modelsSupported` (case-insensitive, `_` and `-` alike), whose
//     model id is that entry lowercased. A `boot.models` key replaces any
//     modelsSupported entry it matches that way, so every spelling of a model
//     gets the same id (and so the same store and RPC keys);
//   - the worker id is `<prefix>-<model>-<rack>` (`<prefix>-<rack>` for a pool),
//     so persistent stores and RPC seeds are stable per rack. The prefix is
//     `boot.workerIdPrefix`, else the package name without its scope and its
//     `mdk-worker-` prefix / `-mdk-worker` suffix.
const PKG_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/

function _defaultPrefix (pkg) {
  return pkg.replace(/^@[^/]+\//, '').replace(/^mdk-worker-/, '').replace(/-mdk-worker$/, '')
}

function _normModel (value) {
  return String(value).toUpperCase().replace(/_/g, '-')
}

// The boot spec read from a worker package's mdk-contract.json.
function workerBootSpec (pkg, pkgDir) {
  const contractPath = path.join(pkgDir, 'mdk-contract.json')
  if (!fs.existsSync(contractPath)) {
    throw new Error(`ERR_MDK_WORKER_CONTRACT_MISSING: ${pkg} has no mdk-contract.json`)
  }
  const contract = JSON.parse(fs.readFileSync(contractPath, 'utf8'))
  const metadata = contract.metadata || {}
  const boot = contract.boot || {}
  // Keyed by normalized name so `D40-M56` (modelsSupported) and `D40_M56`
  // (boot.models) are one model, not two with different ids.
  const byNorm = new Map()
  for (const m of metadata.modelsSupported || []) byNorm.set(_normModel(m), [m, String(m).toLowerCase()])
  for (const [k, id] of Object.entries(boot.models || {})) byNorm.set(_normModel(k), [k, id])
  const models = Object.fromEntries(byNorm.values())
  return {
    pkg,
    pkgDir,
    prefix: boot.workerIdPrefix || _defaultPrefix(pkg),
    pool: metadata.deviceFamily === 'minerpool',
    models
  }
}

// The model id for TYPE, or null when the package does not support it.
function resolveWorkerModel (spec, type) {
  const want = _normModel(type)
  const key = Object.keys(spec.models).find((k) => _normModel(k) === want)
  return key ? spec.models[key] : null
}

// `load` is the module loader (require by default; tests inject a fake).
function resolveWorkerBoot (worker, load = require) {
  if (typeof worker !== 'string' || !PKG_NAME_RE.test(worker)) {
    throw new Error(`ERR_MDK_WORKER_UNKNOWN: "${worker}" is not a worker package name (e.g. @tetherto/mdk-worker-avalon)`)
  }
  const resolve = typeof load.resolve === 'function' ? load.resolve : require.resolve
  let pkgDir
  try {
    pkgDir = path.dirname(resolve(`${worker}/package.json`))
  } catch (err) {
    throw new Error(`ERR_MDK_WORKER_UNKNOWN: cannot resolve worker package "${worker}" (${err.message})`)
  }
  const spec = workerBootSpec(worker, pkgDir)
  return { spec, factory: (opts) => _bootV2(pkgDir, opts, load) }
}

// The device list a standalone V2 worker boots with: MDK_WORKER_DEVICES, a
// JSON array of { id, opts, metadata?, info? } (the mdk.yaml `devices` shape,
// `info` deprecated for `metadata`;
// { deviceId, config } is accepted too), or MDK_WORKER_DEVICES_FILE naming a
// JSON file with that array (or `{ devices: [...] }`, the shape startServices
// writes). The list is fixed for the process.
function parseWorkerDevices (env = process.env) {
  let raw = env.MDK_WORKER_DEVICES
  if (!raw && env.MDK_WORKER_DEVICES_FILE) raw = fs.readFileSync(path.resolve(env.MDK_WORKER_DEVICES_FILE), 'utf8')
  if (!raw) {
    throw new Error('ERR_MDK_WORKER_DEVICES_REQUIRED: set MDK_WORKER_DEVICES (a JSON array of { id, opts }) or MDK_WORKER_DEVICES_FILE for this worker')
  }
  let list = _parseJson(raw, 'ERR_MDK_WORKER_DEVICES_INVALID')
  if (list && typeof list === 'object' && !Array.isArray(list) && Array.isArray(list.devices)) list = list.devices
  if (!Array.isArray(list) || !list.length) throw new Error('ERR_MDK_WORKER_DEVICES_INVALID: expected a non-empty JSON array')
  return list.map((d, i) => {
    const deviceId = d && (d.deviceId || d.id)
    if (typeof deviceId !== 'string' || !deviceId) throw new Error(`ERR_MDK_WORKER_DEVICES_INVALID: device ${i} has no id`)
    return {
      deviceId,
      config: { ...(d.config || d.opts || {}) },
      ...(d.metadata ? { metadata: d.metadata } : {}),
      ...(d.info ? { info: d.info } : {})
    }
  })
}

// Worker-level env for a standalone V2 worker (secrets the plugin reads from
// its device env, such as F2POOL_API_SECRET): MDK_WORKER_ENV, a JSON object,
// or MDK_WORKER_ENV_FILE naming a JSON file with that object. A file
// startServices wrote is `{ _generated, env: {...} }` and is unwrapped.
function parseWorkerEnv (env = process.env) {
  let raw = env.MDK_WORKER_ENV
  let fromFile = false
  if (!raw && env.MDK_WORKER_ENV_FILE) {
    raw = fs.readFileSync(path.resolve(env.MDK_WORKER_ENV_FILE), 'utf8')
    fromFile = true
  }
  if (!raw) return {}
  let parsed = _parseJson(raw, 'ERR_MDK_WORKER_ENV_INVALID')
  if (fromFile && parsed && typeof parsed === 'object' && Object.hasOwn(parsed, '_generated')) parsed = parsed.env
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('ERR_MDK_WORKER_ENV_INVALID: expected a JSON object')
  return parsed
}

// The commands a standalone V2 worker answers write.calls.request for, each
// with the approve votes it needs (the mdk.yaml `config.writeActions` shape):
// MDK_WORKER_WRITE_ACTIONS, a JSON object such as {"reboot":2}. The runtime
// checks the names and vote counts; null when unset.
function parseWorkerWriteActions (env = process.env) {
  if (!env.MDK_WORKER_WRITE_ACTIONS) return null
  const parsed = _parseJson(env.MDK_WORKER_WRITE_ACTIONS, 'ERR_MDK_WORKER_WRITE_ACTIONS_INVALID')
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('ERR_MDK_WORKER_WRITE_ACTIONS_INVALID: expected a JSON object')
  return parsed
}

// The fields a standalone V2 worker's device metadata may carry (the
// mdk.yaml `config.metadata` shape): MDK_WORKER_METADATA_SCHEMA, a JSON
// object. The runtime checks it and each device's metadata against it.
function parseWorkerMetadataSchema (env = process.env) {
  if (!env.MDK_WORKER_METADATA_SCHEMA) return null
  const parsed = _parseJson(env.MDK_WORKER_METADATA_SCHEMA, 'ERR_MDK_WORKER_METADATA_SCHEMA_INVALID')
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('ERR_MDK_WORKER_METADATA_SCHEMA_INVALID: expected a JSON object')
  return parsed
}

async function _bootV2 (pkgDir, opts, load = require) {
  const { WorkerRuntimeV2 } = load('@tetherto/mdk-worker')
  const runtime = new WorkerRuntimeV2(pkgDir, {
    workerId: opts.workerId,
    storeDir: opts.storeDir,
    kernelTopic: opts.kernelTopic || null,
    bootstrap: opts.bootstrap || null,
    dhtHost: opts.dhtHost || null,
    allowedKeys: opts.allowedKeys || [],
    allowAll: opts.allowAll === true,
    env: opts.env || {},
    // The runtime reads writeActions from config and checks it against the contract.
    config: { ...(opts.model ? { model: opts.model } : {}), ...(opts.writeActions ? { writeActions: opts.writeActions } : {}) },
    metadataSchema: opts.metadataSchema || null,
    devices: opts.devices
  })
  await runtime.start()
  return { runtime, stop: () => runtime.stop() }
}

function requireMdk () {
  return require('@tetherto/mdk-core')
}

// Same topic-file rendezvous as getKernel's standalone DHT mode (a worker may
// boot before the kernel and writes the topic file a later getKernel() picks
// up).
//
// The data dir is created (or tightened) owner-only: it also holds the Kernel
// key file and the trusted-keys dir. A new topic is written to a private temp
// file and linked into place, which fails if the file exists, so two workers
// booting at once end up on the one topic that won, never on two, and nobody
// reads a half-written file.
function resolveKernelTopic (topicFile = requireMdk().DEFAULT_TOPIC_FILE) {
  _ensurePrivateDir(path.dirname(topicFile))
  const existing = _readTopic(topicFile)
  if (existing) return existing
  const kernelTopic = crypto.randomBytes(32).toString('hex')
  const tmp = `${topicFile}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmp, kernelTopic, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    fs.linkSync(tmp, topicFile)
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
    const won = _readTopic(topicFile)
    if (!won) throw new Error(`ERR_MDK_TOPIC_FILE_INVALID: ${topicFile} does not hold a 32-byte hex topic`)
    return won
  } finally {
    try { fs.unlinkSync(tmp) } catch {}
  }
  return kernelTopic
}

function _readTopic (file) {
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8').trim()
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
  if (!/^[0-9a-f]{64}$/i.test(raw)) throw new Error(`ERR_MDK_TOPIC_FILE_INVALID: ${file} does not hold a 32-byte hex topic`)
  return raw.toLowerCase()
}

// Worker RPC is fail-closed. A standalone worker admits the Kernel's client
// key from the default trusted-keys dir plus any MDK_WORKER_ALLOWED_KEYS
// (comma-separated hex); MDK_WORKER_ALLOW_ALL=1 is the explicit development
// opt-out.
function resolveWorkerTrust (env = process.env) {
  const { DEFAULT_TRUSTED_KEYS_DIR } = requireMdk()
  const { readTrustedKeys, KERNEL_KEY_NAME } = require('@tetherto/mdk-core/lib/local-discovery')
  const allowAll = env.MDK_WORKER_ALLOW_ALL === '1' || env.MDK_WORKER_ALLOW_ALL === 'true'
  const allowedKeys = [
    ...(env.MDK_WORKER_ALLOWED_KEYS || '').split(',').map((k) => k.trim()).filter(Boolean),
    ...readTrustedKeys(DEFAULT_TRUSTED_KEYS_DIR).filter((k) => k.name === KERNEL_KEY_NAME).map((k) => k.key)
  ]
  if (!allowAll && allowedKeys.length === 0) {
    throw new Error(`ERR_MDK_WORKER_ALLOWED_KEYS_REQUIRED: no trusted keys in ${DEFAULT_TRUSTED_KEYS_DIR} — start the Kernel first (it publishes kernel.pub), set MDK_WORKER_ALLOWED_KEYS, or MDK_WORKER_ALLOW_ALL=1 for local development`)
  }
  return { allowedKeys: [...new Set(allowedKeys)], allowAll, dir: DEFAULT_TRUSTED_KEYS_DIR }
}

// Keep following the trusted-keys dir after boot (a Gateway may publish later).
function _followTrust (handle, dir) {
  const { trustKeysFromDir } = require('@tetherto/mdk-core/lib/local-discovery')
  if (handle && handle.runtime) trustKeysFromDir(handle.runtime, dir)
  return handle
}

// Private HyperDHT settings (MDK_DHT_BOOTSTRAP, MDK_DHT_HOST) every service
// process passes to the DHT nodes it starts; empty means the public DHT.
function resolveDht (env = process.env) {
  return requireMdk().dhtFromEnv(env)
}

async function runWorker (repoRoot) {
  if (typeof repoRoot !== 'string' || !repoRoot) {
    throw new Error('ERR_MDK_REPO_ROOT_REQUIRED: runWorker needs MDK_REPO_ROOT, a writable folder for the config tree')
  }
  const { initialize } = requireMdk()
  const worker = process.env.WORKER
  const type = process.env.TYPE
  const rack = process.env.RACK

  if (!worker || !rack) {
    throw new Error('ERR_MDK_WORKER_ENV: WORKER and RACK are required')
  }
  if (!RACK_NAME.test(rack)) {
    throw new Error(`ERR_MDK_WORKER_ENV: RACK ${JSON.stringify(rack)} may only use letters, digits, ".", "_" and "-"`)
  }

  initialize({ root: repoRoot })

  const root = process.env.MDK_WORKER_ROOT ||
    path.join(process.cwd(), 'data', rack)
  _ensurePrivateDir(root)
  const kernelTopic = resolveKernelTopic()
  const { allowedKeys, allowAll, dir: trustDir } = resolveWorkerTrust()
  const dht = resolveDht()

  const { spec, factory } = resolveWorkerBoot(worker)

  const v2 = { devices: parseWorkerDevices(), env: parseWorkerEnv(), metadataSchema: parseWorkerMetadataSchema(), writeActions: parseWorkerWriteActions() }

  if (spec.pool) {
    const workerId = `${spec.prefix}-${rack}`
    const storeDir = path.join(root, 'workers', workerId, 'store')
    _ensurePrivateDir(storeDir)
    return _followTrust(await factory({ workerId, rack, storeDir, root, kernelTopic, allowedKeys, allowAll, ...dht, ...v2 }), trustDir)
  }

  if (!type) {
    throw new Error('ERR_MDK_WORKER_ENV: TYPE is required')
  }
  const model = resolveWorkerModel(spec, type)
  if (!model) {
    throw new Error(`ERR_MDK_WORKER_UNKNOWN: ${worker} does not support model ${type} (one of ${Object.keys(spec.models).join(', ')})`)
  }

  const workerId = `${spec.prefix}-${model}-${rack}`
  const storeDir = path.join(root, 'workers', workerId, 'store')
  _ensurePrivateDir(storeDir)

  const opts = { workerId, storeDir, kernelTopic, allowedKeys, allowAll, model, ...dht, ...v2 }
  return _followTrust(await factory(opts), trustDir)
}

// The gateway worker's CLI flags; they land on its ctx, where it also reads
// its DHT settings.
function gatewayArgs ({ env, port, dht = {}, serviceRoot }) {
  return [
    '--wtype', 'wrk-node-http',
    '--env', env,
    '--port', String(port),
    ...(serviceRoot ? ['--serviceRoot', serviceRoot] : []),
    ...(dht.bootstrap ? ['--kernelBootstrap', dht.bootstrap.join(',')] : []),
    ...(dht.dhtHost ? ['--kernelDhtHost', dht.dhtHost] : [])
  ]
}

function runGateway () {
  const serviceRoot = gatewayServiceRoot()

  const env = process.env.MDK_ENV || 'development'
  const port = process.env.PORT || '3000'
  const workerPath = path.join(gatewayPackageDir(), 'worker.js')

  // bfx-svc-boot-js reads config and the worker from --serviceRoot: the
  // site-local root, never the installed package.
  const child = spawn(process.execPath, [workerPath, ...gatewayArgs({ env, port, dht: resolveDht(), serviceRoot })], {
    cwd: serviceRoot,
    stdio: 'inherit',
    env: process.env
  })

  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', (code, signal) => {
      if (code === 0) return resolve()
      reject(new Error(
        `gateway exited with code ${code}${signal ? ` (${signal})` : ''}`
      ))
    })
  })
}

// The private HyperDHT bootstrap for a local / air-gapped site:
//   MDK_DHT_HOST   address it is reached at and advertised as (default 127.0.0.1)
//   MDK_DHT_PORT   UDP port (default 31737)
//   MDK_DHT_NODES  persistent nodes alongside it (default 2)
// Runs until SIGINT/SIGTERM.
async function runDhtBootstrap (env = process.env) {
  const { startDhtBootstrap, onShutdown } = requireMdk()
  const net = await startDhtBootstrap({
    host: env.MDK_DHT_HOST || '127.0.0.1',
    ...(env.MDK_DHT_PORT ? { port: Number(env.MDK_DHT_PORT) } : {}),
    ...(env.MDK_DHT_NODES ? { nodes: Number(env.MDK_DHT_NODES) } : {})
  })
  console.log(`mdk dht-bootstrap: serving ${net.bootstrap.join(',')} (set MDK_DHT_BOOTSTRAP=${net.bootstrap.join(',')} on every service)`)
  onShutdown(() => net.close())
  return net
}

async function main () {
  const service = process.env.SERVICE

  if (!service) {
    throw new Error('ERR_MDK_SERVICE_ENV: SERVICE env var is required (gateway | worker | dht-bootstrap)')
  }

  if (service === 'dht-bootstrap') {
    return runDhtBootstrap()
  }

  if (service === 'gateway') {
    return runGateway()
  }

  if (service === 'worker') {
    return runWorker(resolveRepoRoot())
  }

  throw new Error(`ERR_MDK_SERVICE_UNKNOWN: "${service}"`)
}

module.exports = {
  resolveRepoRoot,
  gatewayPackageDir,
  gatewayServiceRoot,
  ensureConfigFromExamples,
  resolveKernelTopic,
  RACK_NAME,
  workerBootSpec,
  resolveWorkerModel,
  resolveWorkerBoot,
  runGateway,
  gatewayArgs,
  runWorker,
  runDhtBootstrap,
  resolveWorkerTrust,
  resolveDht,
  main,
  parseWorkerDevices,
  parseWorkerEnv,
  parseWorkerMetadataSchema,
  parseWorkerWriteActions
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
