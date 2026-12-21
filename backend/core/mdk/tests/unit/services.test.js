'use strict'

const test = require('brittle')
const fs = require('fs')
const path = require('path')
const childProcess = require('child_process')

// services.js destructures execFileSync at require time, so patching
// child_process.execFileSync only takes effect on a *fresh* evaluation of
// services.js — if some other test file (e.g. anything requiring
// mdk/index.js, which requires ./services) already loaded and cached it in
// this same process, requiring it again here would silently hand back that
// stale, unpatched copy and this suite would shell out to a real
// `pm2 start`. Bust the cache so our require below is
// guaranteed to re-evaluate services.js against our patched execFileSync,
// regardless of load order across the whole test run.
const execCalls = []
childProcess.execFileSync = (file, args, opts) => {
  execCalls.push({ file, args, opts })
}

delete require.cache[require.resolve('../../services')]
const { startServices, GENERATED_MARKER } = require('../../services')

const repoRoot = path.join(__dirname, '..', '..', '..', '..', '..')

// Every Worker package is directory-loaded onto WorkerRuntimeV2, so it needs a device list.
const AVALON_WK = {
  kind: 'worker',
  name: 'wk',
  worker: '@tetherto/mdk-worker-avalon',
  type: 'A1346',
  rack: 'r1',
  devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }]
}

// A tmp site dir nested under the real repo root so the generated mdk/ entry
// resolves @tetherto/* packages through the workspace node_modules.
function useTmpSiteDir (t) {
  const siteDir = fs.mkdtempSync(path.join(repoRoot, '.mdk-svc-test-'))
  const prevCwd = process.cwd()
  process.chdir(siteDir)
  t.teardown(() => {
    process.chdir(prevCwd)
    fs.rmSync(siteDir, { recursive: true, force: true })
  })
  return siteDir
}

test('startServices throws for an unsupported runtime', async (t) => {
  await t.exception(startServices({ runtime: 'nope' }), /Unsupported runtime: nope/)
  await t.exception(startServices({ runtime: 'docker', repoRoot, image: 'mdk:latest', services: [] }), /Unsupported runtime: docker \(only "pm2" is supported/)
})

test('startServices refuses Docker-only options before writing anything', async (t) => {
  const siteDir = useTmpSiteDir(t)
  const run = (over) => startServices({ runtime: 'pm2', repoRoot, services: [AVALON_WK], ...over })
  await t.exception(run({ image: 'mdk:latest' }), /ERR_MDK_SERVICES_OPTION_UNSUPPORTED: image only applied/)
  await t.exception(run({ host: '127.0.0.1' }), /ERR_MDK_SERVICES_OPTION_UNSUPPORTED: host only applied/)
  await t.exception(run({ dht: { subnet: '10.0.0.0/24', internal: true } }), /ERR_MDK_SERVICES_OPTION_UNSUPPORTED: dht.subnet, dht.internal only applied/)
  await t.exception(run({ services: [{ kind: 'gateway', name: 'gw', port: 3000, host: '0.0.0.0' }] }), /ERR_MDK_SERVICES_OPTION_UNSUPPORTED: services\["gw"\].host only applied/)
  t.absent(fs.existsSync(path.join(siteDir, 'ecosystem.config.js')), 'no ecosystem written')
})

test('startServices dispatches to pm2, writes ecosystem.config.js, does not autostart by default', async (t) => {
  const siteDir = useTmpSiteDir(t)
  execCalls.length = 0

  await startServices({
    runtime: 'pm2',
    repoRoot,
    services: [
      { kind: 'gateway', name: 'gw', port: 3000 },
      { kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }
    ]
  })

  const ecosystemPath = path.join(siteDir, 'ecosystem.config.js')
  t.ok(fs.existsSync(ecosystemPath), 'ecosystem.config.js written')
  const written = require(ecosystemPath)
  t.is(written.apps.length, 2)
  t.is(written.apps[0].name, 'mdk-gw')
  t.is(written.apps[0].env.SERVICE, 'gateway')
  t.is(written.apps[0].env.PORT, '3000')
  t.is(written.apps[1].name, 'mdk-wk')
  t.is(written.apps[1].env.SERVICE, 'worker')
  t.is(written.apps[1].env.WORKER, '@tetherto/mdk-worker-avalon')
  t.is(written.apps[1].env.RACK, 'r1')
  t.is(written.apps[1].env.MDK_REPO_ROOT, path.resolve(repoRoot), 'checkout handed to the process explicitly')

  t.ok(fs.existsSync(path.join(siteDir, 'mdk', 'worker.js')), 'ensureMdkWorker copied worker.js')
  t.ok(fs.existsSync(path.join(siteDir, 'mdk', 'utils', 'service-bootstrap.js')), 'ensureMdkWorker copied service-bootstrap.js')
  t.is(execCalls.length, 0, 'no autostart requested, pm2 not invoked')
})

test('startServices pm2 autostarts when shouldAutoStart is set', async (t) => {
  useTmpSiteDir(t)
  execCalls.length = 0

  await startServices({
    runtime: 'pm2',
    repoRoot,
    shouldAutoStart: true,
    services: [{ kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }]
  })

  t.is(execCalls.length, 1)
  t.is(execCalls[0].file, 'pm2')
  t.alike(execCalls[0].args, ['start', path.join(process.cwd(), 'ecosystem.config.js')])
})

test('startServices removes stale generated legacy pm2-bootstrap.js files only', async (t) => {
  const siteDir = useTmpSiteDir(t)

  fs.mkdirSync(path.join(siteDir, 'mdk', 'utils'), { recursive: true })
  fs.writeFileSync(path.join(siteDir, 'mdk', 'pm2-bootstrap.js'), '// Auto-generated by @tetherto/mdk', 'utf8')
  fs.writeFileSync(path.join(siteDir, 'mdk', 'utils', 'pm2-bootstrap.js'), `// ${GENERATED_MARKER}`, 'utf8')

  await startServices({
    runtime: 'pm2',
    repoRoot,
    services: [{ kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }]
  })

  t.absent(fs.existsSync(path.join(siteDir, 'mdk', 'pm2-bootstrap.js')), 'stale root legacy file removed')
  t.absent(fs.existsSync(path.join(siteDir, 'mdk', 'utils', 'pm2-bootstrap.js')), 'stale utils legacy file removed')
})

test('startServices removes a generated docker-compose.generated.yml but keeps a hand-written one', async (t) => {
  const siteDir = useTmpSiteDir(t)
  const compose = path.join(siteDir, 'docker-compose.generated.yml')

  fs.writeFileSync(compose, `# ${GENERATED_MARKER} — do not edit manually\nversion: '3.8'\n`)
  await startServices({ runtime: 'pm2', repoRoot, services: [AVALON_WK] })
  t.absent(fs.existsSync(compose), 'generated compose file removed')

  fs.writeFileSync(compose, 'services: {}\n')
  await startServices({ runtime: 'pm2', repoRoot, services: [AVALON_WK] })
  t.ok(fs.existsSync(compose), 'hand-written compose file kept')
})

test('startServices refuses to overwrite user files in the site dir', async (t) => {
  const siteDir = useTmpSiteDir(t)
  const services = [{ kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }]

  fs.writeFileSync(path.join(siteDir, 'ecosystem.config.js'), 'module.exports = { mine: true }\n')
  await t.exception(startServices({ runtime: 'pm2', repoRoot, services }), /ERR_MDK_GENERATED_FILE_CONFLICT/)
  t.is(fs.readFileSync(path.join(siteDir, 'ecosystem.config.js'), 'utf8'), 'module.exports = { mine: true }\n', 'user file untouched')

  await startServices({ runtime: 'pm2', repoRoot, services, overwrite: true })
  t.ok(fs.readFileSync(path.join(siteDir, 'ecosystem.config.js'), 'utf8').includes(GENERATED_MARKER), 'overwrite: true replaces it')

  // Generated files are regenerated freely.
  await startServices({ runtime: 'pm2', repoRoot, services })

  fs.writeFileSync(path.join(siteDir, 'mdk', 'worker.js'), '// hand-written\n')
  await t.exception(startServices({ runtime: 'pm2', repoRoot, services }), /ERR_MDK_GENERATED_FILE_CONFLICT/)
})

test('startServices requires an explicit repoRoot and never searches for one', async (t) => {
  useTmpSiteDir(t)
  const services = [{ kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }]
  await t.exception(startServices({ runtime: 'pm2', services }), /ERR_MDK_REPO_ROOT_REQUIRED/)
  await t.exception(startServices({ runtime: 'pm2', repoRoot: '', services }), /ERR_MDK_REPO_ROOT_REQUIRED/)
})

test('startServices pm2 dht profile - loopback bootstrap app and env on every process', async (t) => {
  const siteDir = useTmpSiteDir(t)

  await startServices({
    runtime: 'pm2',
    repoRoot,
    dht: {},
    services: [
      { kind: 'gateway', name: 'gw', port: 3000 },
      { kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }
    ]
  })

  const { apps } = require(path.join(siteDir, 'ecosystem.config.js'))
  t.is(apps.length, 3)
  t.is(apps[0].name, 'mdk-dht-bootstrap', 'bootstrap starts first')
  t.is(apps[0].env.SERVICE, 'dht-bootstrap')
  t.is(apps[0].env.MDK_DHT_HOST, '127.0.0.1')
  t.is(apps[0].env.MDK_DHT_PORT, '31737')
  for (const app of apps.slice(1)) {
    t.is(app.env.MDK_DHT_BOOTSTRAP, '127.0.0.1:31737', `${app.name} joins the private bootstrap`)
    t.is(app.env.MDK_DHT_HOST, '127.0.0.1', `${app.name} binds loopback`)
  }
})

test('startServices pm2 dht profile - an existing LAN list and interface, no generated bootstrap', async (t) => {
  const siteDir = useTmpSiteDir(t)

  await startServices({
    runtime: 'pm2',
    repoRoot,
    dht: { bootstrap: ['10.0.0.5:49737'], host: '10.0.0.7' },
    services: [{ kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }]
  })

  const { apps } = require(path.join(siteDir, 'ecosystem.config.js'))
  t.is(apps.length, 1, 'no bootstrap app')
  t.is(apps[0].env.MDK_DHT_BOOTSTRAP, '10.0.0.5:49737')
  t.is(apps[0].env.MDK_DHT_HOST, '10.0.0.7')
})

test('startServices pm2 dht profile - a LAN list without a host binds every interface', async (t) => {
  const siteDir = useTmpSiteDir(t)

  await startServices({
    runtime: 'pm2',
    repoRoot,
    dht: { bootstrap: ['10.0.0.5:49737'] },
    services: [{ kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }]
  })

  const { apps } = require(path.join(siteDir, 'ecosystem.config.js'))
  t.is(apps[0].env.MDK_DHT_BOOTSTRAP, '10.0.0.5:49737')
  t.absent('MDK_DHT_HOST' in apps[0].env, 'no loopback bind toward a LAN bootstrap')
})

test('startServices dht profile refuses public bootstrap nodes and bad hosts', async (t) => {
  useTmpSiteDir(t)
  const services = [{ kind: 'worker', name: 'wk', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028 } }] }]
  await t.exception(startServices({ runtime: 'pm2', repoRoot, services, dht: { bootstrap: ['node1.hyperdht.org:49737'] } }), /ERR_MDK_DHT_BOOTSTRAP_PUBLIC/)
  await t.exception(startServices({ runtime: 'pm2', repoRoot, services, dht: { host: 'localhost' } }), /ERR_MDK_DHT_HOST_INVALID/)
  await t.exception(startServices({ runtime: 'pm2', repoRoot, services, dht: { host: '127.0.0.1', bootstrap: ['10.0.0.5:49737'] } }), /ERR_MDK_DHT_HOST_UNREACHABLE/)
})

const { resolveWorkerBoot, parseWorkerDevices, parseWorkerEnv, parseWorkerWriteActions } = require('../../utils/service-bootstrap')

// Every in-repo Worker package, as a startServices Worker entry with devices.
// The boot spec comes from each package's own mdk-contract.json, so this does
// not restate what a family supports.
const V2_WORKERS = [
  '@tetherto/mdk-worker-avalon',
  '@tetherto/mdk-worker-abb',
  '@tetherto/mdk-worker-satec',
  '@tetherto/mdk-worker-schneider',
  '@tetherto/mdk-worker-f2pool'
]
const V2_SERVICES = V2_WORKERS.map((worker, i) => {
  const { spec } = resolveWorkerBoot(worker)
  return {
    kind: 'worker',
    name: `v2-${i}`,
    worker,
    ...(spec.pool ? {} : { type: Object.keys(spec.models)[0] }),
    rack: 'r1',
    devices: [{ id: `${spec.prefix}-1`, opts: { address: '127.0.0.1', port: 1000 + i, password: 'device-secret' } }],
    env: { API_SECRET: 'worker-secret' }
  }
})

test('startServices pm2 points every V2 Worker at a devices file it boots with', async (t) => {
  const siteDir = useTmpSiteDir(t)
  t.ok(V2_SERVICES.length >= 5, 'covers every migrated family')

  await startServices({ runtime: 'pm2', repoRoot, services: V2_SERVICES })

  const ecosystem = fs.readFileSync(path.join(siteDir, 'ecosystem.config.js'), 'utf8')
  t.absent(ecosystem.includes('device-secret'), 'device credentials stay out of ecosystem.config.js')
  t.absent(ecosystem.includes('worker-secret'), 'worker env stays out of ecosystem.config.js')

  const { apps } = require(path.join(siteDir, 'ecosystem.config.js'))
  for (const svc of V2_SERVICES) {
    const { env } = apps.find((a) => a.name === `mdk-${svc.name}`)
    t.is(env.MDK_WORKER_DEVICES_FILE, path.join(siteDir, 'mdk-workers', `${svc.name}.devices.json`), `${svc.worker}: devices file set`)
    t.alike(parseWorkerDevices(env), [{ deviceId: svc.devices[0].id, config: svc.devices[0].opts }], `${svc.worker}: boots with its devices`)
    t.alike(parseWorkerEnv(env), svc.env, `${svc.worker}: boots with its worker env`)
    if (process.platform !== 'win32') {
      t.is(fs.statSync(env.MDK_WORKER_DEVICES_FILE).mode & 0o777, 0o600, `${svc.worker}: devices file is owner-only`)
      t.is(fs.statSync(env.MDK_WORKER_ENV_FILE).mode & 0o777, 0o600, `${svc.worker}: env file is owner-only`)
    }
  }
})

test('startServices passes a Worker its writeActions in MDK_WORKER_WRITE_ACTIONS', async (t) => {
  const siteDir = useTmpSiteDir(t)
  await startServices({ runtime: 'pm2', repoRoot, services: [{ ...AVALON_WK, writeActions: { reboot: 2 } }, { ...AVALON_WK, name: 'wk2' }] })
  const { apps } = require(path.join(siteDir, 'ecosystem.config.js'))
  const env = (name) => apps.find((a) => a.name === `mdk-${name}`).env
  t.alike(parseWorkerWriteActions(env(AVALON_WK.name)), { reboot: 2 }, 'the runtime boots with the allowlist')
  t.absent('MDK_WORKER_WRITE_ACTIONS' in env('wk2'), 'a Worker without writeActions gets no variable')
})

test('startServices refuses a malformed writeActions before writing anything', async (t) => {
  const siteDir = useTmpSiteDir(t)
  for (const writeActions of [['reboot', 2], null, 'reboot']) {
    await t.exception(startServices({ runtime: 'pm2', repoRoot, services: [{ ...AVALON_WK, writeActions }] }), /ERR_MDK_WORKER_WRITE_ACTIONS_INVALID/)
  }
  t.absent(fs.existsSync(path.join(siteDir, 'ecosystem.config.js')), 'no ecosystem written')
})

test('startServices refuses a V2 Worker without devices before writing anything', async (t) => {
  const siteDir = useTmpSiteDir(t)
  for (const svc of V2_SERVICES) {
    const { devices, ...noDevices } = svc
    await t.exception(startServices({ runtime: 'pm2', repoRoot, services: [noDevices] }), /ERR_MDK_WORKER_DEVICES_REQUIRED/, `${svc.worker}: pm2`)
    await t.exception(startServices({ runtime: 'pm2', repoRoot, services: [{ ...noDevices, devices: [] }] }), /ERR_MDK_WORKER_DEVICES_REQUIRED/, `${svc.worker}: empty`)
  }
  t.absent(fs.existsSync(path.join(siteDir, 'ecosystem.config.js')), 'no ecosystem written')
  t.absent(fs.existsSync(path.join(siteDir, 'mdk')), 'no mdk/ entry written')
})

test('startServices validates Worker devices, env and names', async (t) => {
  useTmpSiteDir(t)
  const run = (svc) => startServices({ runtime: 'pm2', repoRoot, services: [{ ...AVALON_WK, ...svc }] })
  await t.exception(run({ devices: [{ opts: {} }] }), /ERR_MDK_WORKER_DEVICES_INVALID: device 0 has no id/)
  await t.exception(run({ env: ['x'] }), /ERR_MDK_WORKER_ENV_INVALID/)
  await t.exception(run({ env: null }), /ERR_MDK_WORKER_ENV_INVALID/)
  await t.exception(run({ name: '../escape' }), /ERR_MDK_SERVICE_NAME_INVALID/)
})

// Every Worker package is directory-loaded onto WorkerRuntimeV2, which boots
// from a fixed device list, so a service without one is refused here rather
// than generating a stack whose Worker exits at boot.
test('startServices refuses a Worker service with no devices', async (t) => {
  useTmpSiteDir(t)
  await t.exception(
    startServices({ runtime: 'pm2', repoRoot, services: [{ kind: 'worker', name: 'ant', worker: '@tetherto/mdk-worker-antspace', type: 'HK3', rack: 'r1' }] }),
    /ERR_MDK_WORKER_DEVICES_REQUIRED/
  )
})

test('startServices drops a stale generated env file when env is removed', async (t) => {
  const siteDir = useTmpSiteDir(t)
  const envFile = path.join(siteDir, 'mdk-workers', 'wk.env.json')
  await startServices({ runtime: 'pm2', repoRoot, services: [{ ...AVALON_WK, env: { A: '1' } }] })
  t.ok(fs.existsSync(envFile))
  await startServices({ runtime: 'pm2', repoRoot, services: [{ ...AVALON_WK }] })
  t.absent(fs.existsSync(envFile), 'removed')
  const content = fs.readFileSync(path.join(siteDir, 'ecosystem.config.js'), 'utf8')
  t.absent(content.includes('MDK_WORKER_ENV_FILE'))
})

test('startServices refuses to overwrite a hand-written devices file', async (t) => {
  const siteDir = useTmpSiteDir(t)
  fs.mkdirSync(path.join(siteDir, 'mdk-workers'))
  fs.writeFileSync(path.join(siteDir, 'mdk-workers', 'wk.devices.json'), '[{"id":"mine"}]')
  await t.exception(startServices({ runtime: 'pm2', repoRoot, services: [{ ...AVALON_WK }] }), /ERR_MDK_GENERATED_FILE_CONFLICT/)
})

test('startServices refuses service names, ports and racks that could reach the stack definition', async (t) => {
  const base = { runtime: 'pm2', repoRoot }
  const gw = (over) => ({ kind: 'gateway', name: 'gw', port: 3000, ...over })
  const wk = (over) => ({ kind: 'worker', name: 'w1', worker: '@tetherto/mdk-worker-avalon', type: 'A1346', rack: 'r1', devices: [{ id: 'a', opts: {} }], ...over })
  const cases = [
    [[gw({ name: 'gw:\n    privileged: true' })], /ERR_MDK_SERVICE_NAME_INVALID/],
    [[gw({ port: '3000"\n    privileged: true' })], /ERR_MDK_SERVICE_PORT_INVALID/],
    [[gw({ port: 70000 })], /ERR_MDK_SERVICE_PORT_INVALID/],
    [[wk({ rack: '../../etc' })], /ERR_MDK_SERVICE_RACK_INVALID/],
    [[gw(), gw()], /ERR_MDK_SERVICE_NAME_INVALID: "gw" is used twice/]
  ]
  for (const [services, re] of cases) {
    await t.exception(startServices({ ...base, services }), re)
  }
})

test('worker inputs are written owner-only through a fresh file, replacing a planted symlink', { skip: process.platform === 'win32' }, async (t) => {
  const site = useTmpSiteDir(t)

  const inputs = path.join(site, 'mdk-workers')
  fs.mkdirSync(inputs, { mode: 0o755 })
  fs.chmodSync(inputs, 0o755)
  const victim = path.join(site, 'victim.txt')
  fs.writeFileSync(victim, 'untouched')
  fs.symlinkSync(victim, path.join(inputs, 'w1.devices.json'))

  await startServices({ runtime: 'pm2', repoRoot, overwrite: true, services: [{ ...AVALON_WK, name: 'w1', rack: 'r1', devices: [{ id: 'a', opts: { password: 'secret' } }] }] })
  t.is(fs.readFileSync(victim, 'utf8'), 'untouched', 'the symlink target is not written through')
  const file = path.join(inputs, 'w1.devices.json')
  t.absent(fs.lstatSync(file).isSymbolicLink())
  t.is(fs.statSync(file).mode & 0o777, 0o600)
  t.is(fs.statSync(inputs).mode & 0o777, 0o700, 'mdk-workers/ is tightened')
})
