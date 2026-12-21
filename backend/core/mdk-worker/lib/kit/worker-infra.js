'use strict'

const crypto = require('node:crypto')
const debug = require('debug')('mdk:worker-infra')
const StoreFacility = require('@tetherto/hp-svc-facs-store')
const LogsService = require('./services/logs.service')
const LogHistoryService = require('./services/log-history.service')
const SettingsService = require('./services/settings.service')
const CommentsService = require('./services/comments.service')
const AlertsService = require('./services/alerts.service')
const StatsService = require('./services/stats.service')
const SnapsService = require('./services/snaps.service')
const ActionsService = require('./services/actions.service')
const DeviceProvisioningService = require('./services/provisioning.service')
const gLibStats = require('@tetherto/mdk-stats')

const THING_CONF_DEFAULTS = {
  collectSnapsItvMs: 60000,
  rotateLogsItvMs: 120000,
  refreshLogsCacheItvMs: 60000,
  statsRtdItvMs: 30000,
  thingQueryConcurrency: 25,
  storeSnapItvMs: 300000,
  collectSnapTimeoutMs: 120000,
  logKeepCount: 3
}

const TF_MS = { m: 60000, h: 3600000, D: 86400000 }

// Where the applied-seed ledger lives inside the worker's own store.
const SEED_LEDGER_SUB = 'infra_seeds'
const SEED_LEDGER_KEY = 'applied'

function _timeframeIntervals () {
  return gLibStats.defaults.timeframes.map(([tf]) => {
    const n = parseInt(tf, 10)
    const unit = tf.slice(String(n).length)
    return [tf, n * (TF_MS[unit] || 60000)]
  })
}

/**
 * Builds the injectable service set for a runtime-hosted worker:
 * store → provisioning (+ one-time seeding) → logs/settings/comments/
 * alerts/stats/log-history/actions/snaps.
 *
 * Device access is late-bound: services capture deviceCall(), which routes
 * through the accessor installed by bindRuntime(runtime) once the
 * WorkerRuntime exists. Boot order is therefore
 *   createWorkerInfra → new WorkerRuntime({ services }) → bindRuntime →
 *   runtime.start → startTimers
 * and teardown is stop({ runtime }).
 *
 * WorkerRuntimeV2 takes `services` too — it inherits the injection, the
 * telemetry/command built-ins and the write-call path from v1 — so a
 * contract-first plugin gets the same device history, stats and alerts. One
 * difference matters at bindRuntime: a v2 device context carries no `device`,
 * because there is no connect() client to hold. deviceCall() therefore needs a
 * stand-in whose getSnap() runs the plugin's own `snap` channel:
 *
 *   infra.bindRuntime({
 *     getDeviceContext: (id) => runtime.getDeviceContext(id) && {
 *       device: { getSnap: () => collect(id), validateWriteAction: () => 1 }
 *     }
 *   })
 *
 * v2 instances have no getRealtimeData() either, so pass `addlStats: []` to
 * skip the rtd stat timer rather than let it throw once per cadence.
 *
 * opts:
 *   storeDir     (required) persistent store directory
 *   deviceType   (required) e.g. miner-wm-m56s
 *   deviceTags   provisioning tags, e.g. ['whatsminer']
 *   specTags     alert/stat spec lookup tags, e.g. ['miner']
 *   baseType     stats base type, e.g. 'miner'
 *   alertsLib    worker alerts template ({ specs })
 *   statsLib     worker stats template ({ conf, specs })
 *   thingConf    cadence/behavior overrides merged over THING_CONF_DEFAULTS;
 *                `allowedAddressCidrs` (e.g. ['10.0.0.0/8']) is the operator
 *                allowlist for device addresses set by remote registerThing/
 *                updateThing (default: any address except loopback,
 *                link-local/metadata, unspecified, multicast)
 *   provisioningConf  extra provisioning conf (pools, ...)
 *   seedDevices  registerThing payloads, each applied once ever. A ledger in
 *                the store records which ids have been applied, so a run that
 *                failed part-way resumes, and a device an operator deleted is
 *                not re-created. A seed with no `id` is tracked by a key from
 *                its canonical content, except under a ledger with the `anon`
 *                flag (first written over existing devices, or by an older
 *                release), which skips every seed with no `id`.
 *   writeActions allowlist entries [[action, votes], ...]
 *   addlStats    extra stat cadences [[tf, itvMs], ...];
 *                defaults to [['rtd', thingConf.statsRtdItvMs]]
 */
/**
 * A seed's content, written so the same seed always reads the same.
 *
 * Property order is not part of a seed's identity: moving a key in `mdk.yaml`
 * must not change the key derived from it, or the seed is applied a second time
 * and the device duplicated. Object keys are sorted; array order is kept, since
 * that *is* meaningful.
 */
function canonicalSeed (value) {
  if (Array.isArray(value)) return `[${value.map(canonicalSeed).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalSeed(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

async function createWorkerInfra (opts) {
  if (!opts || !opts.storeDir) throw new Error('ERR_STORE_DIR_REQUIRED')
  if (!opts.deviceType) throw new Error('ERR_DEVICE_TYPE_REQUIRED')

  const thingConf = { ...THING_CONF_DEFAULTS, ...opts.thingConf }

  const store = new StoreFacility({}, { storeDir: opts.storeDir }, {})
  await new Promise((resolve, reject) => store.start((err) => (err ? reject(err) : resolve())))

  const closeStore = () => new Promise((resolve) => store.stop(() => resolve()))

  let _getDeviceContext = null
  function deviceCall (deviceId, fn) {
    if (!_getDeviceContext) throw new Error('ERR_RUNTIME_NOT_BOUND')
    const ctx = _getDeviceContext(deviceId)
    if (!ctx) throw new Error(`ERR_DEVICE_UNAVAILABLE: ${deviceId}`)
    return fn(ctx.device)
  }

  // The store is open from here on, but the caller has no handle to stop it
  // until this function returns. An invalid seed or an unreadable record would
  // otherwise reject and leave the storeDir held, so a retry hits a lock
  // instead of the real error.
  let db, logs, provisioning, seeded
  try {
    db = await store.getBee({ name: 'main' }, { keyEncoding: 'utf-8' })
    await db.ready()

    logs = new LogsService({
      store,
      metaLogs: db.sub('meta_logs_00'),
      conf: thingConf
    })

    provisioning = new DeviceProvisioningService({
      db: db.sub('things'),
      logs,
      deviceType: opts.deviceType,
      deviceTags: opts.deviceTags || [],
      conf: {
        allowDuplicateIPs: thingConf.allowDuplicateIPs,
        allowedAddressCidrs: thingConf.allowedAddressCidrs,
        ...opts.provisioningConf
      }
    })
    await provisioning.init()

    // Which seeds have been applied, independent of which devices currently
    // exist. A store written before this ledger existed has no entry, so it is
    // back-filled from whatever is registered: those devices were necessarily
    // seeded or created deliberately, and either way must not be re-seeded.
    const seedDb = db.sub(SEED_LEDGER_SUB)
    const seedLedger = {
      async read () {
        const rec = await seedDb.get(SEED_LEDGER_KEY)
        if (rec) {
          const saved = JSON.parse(rec.value.toString())
          return { ids: new Set(saved.ids || []), anon: saved.anon === true }
        }
        const existing = provisioning.listDeviceIds()
        return { ids: new Set(existing), anon: existing.length > 0 }
      },
      write ({ ids, anon }) {
        return seedDb.put(SEED_LEDGER_KEY, Buffer.from(JSON.stringify({ ids: [...ids], anon })))
      }
    }

    // Seeding is resumable per device rather than all-or-nothing. The old
    // guard was "the store is empty", so a run that saved three of five seeds
    // and then failed left a non-empty store, and every later boot skipped the
    // missing two — the worker came up permanently short.
    //
    // What decides it is a persisted record of which seeds have *ever* been
    // applied, not whether the device exists now. Those differ: a device an
    // operator removed with forgetThings is absent but already applied, and
    // re-creating it on the next boot would quietly undo the deletion.
    //
    // A seed without an `id` is tracked by a key derived from its canonical
    // content, so it resumes like any other (see below), except under a ledger
    // written before those keys, whose `anon` flag still skips every one.
    seeded = 0
    if (Array.isArray(opts.seedDevices) && opts.seedDevices.length) {
      const applied = await seedLedger.read()

      for (const seed of opts.seedDevices) {
        const id = seed && seed.id !== undefined ? String(seed.id) : null
        // A seed with no `id` cannot be recognised by device id on a later boot,
        // so it is tracked by a key derived from its own content. That makes it
        // resumable like any other: one that never ran is still pending after an
        // earlier seed failed, instead of being written off with the batch.
        const key = id ?? `anon:${crypto.createHash('sha256').update(canonicalSeed(seed ?? null)).digest('hex').slice(0, 32)}`

        // A ledger written before those keys existed recorded only that *some*
        // anonymous seed had run, and those devices live under generated ids.
        // Re-applying them by key would duplicate them, so that flag still wins.
        if (id === null && applied.anon) continue
        if (applied.ids.has(key)) continue

        // Present but not in the ledger: registered through registerThing
        // rather than seeded, and only now added to seedDevices. Adopt it —
        // registering again would throw ERR_THING_WITH_ID_ALREADY_EXISTS and
        // stop the worker booting at all. The stored record wins; a seed never
        // overwrites a device that already exists.
        if (id !== null && provisioning.getDevice(id)) {
          applied.ids.add(key)
          await seedLedger.write(applied)
          continue
        }

        // Seeds are operator config, not remote input: no address policy.
        await provisioning.registerThing(seed, { trusted: true })
        seeded++

        // Recorded per seed, keyed or not, so a failure part-way leaves the ones
        // that landed marked and the rest still pending.
        applied.ids.add(key)
        await seedLedger.write(applied)
      }

      await seedLedger.write(applied)
    }
  } catch (err) {
    await closeStore()
    throw err
  }

  const settings = new SettingsService({ settingsDb: db.sub('settings') })

  const comments = new CommentsService({
    loadThing: (req) => provisioning.loadThing(req),
    saveThing: (dev) => provisioning.saveThing(dev),
    // The read, the change and the write in one turn of the provisioning write
    // queue, so two comment edits on one device cannot overwrite each other.
    mutateThing: (req, change) => provisioning.mutateThing(req, change),
    checkThingExists: (req) => provisioning.checkThingExists(req),
    generateId: () => provisioning.generateId(),
    // Set once the transport forwards an authenticated identity as ctx.user.
    requireAuthenticatedUser: thingConf.requireAuthenticatedCommentUser === true
  })

  const specTags = opts.specTags || []

  // snaps ↔ alerts are mutually recursive (alerts persist what snaps collect,
  // snaps evaluate alerts per snapshot) — resolved via this late binding.
  let snaps = null

  const alerts = new AlertsService({
    logs,
    lib: opts.alertsLib,
    conf: { thing: thingConf },
    specTags,
    listDevices: () => (snaps ? snaps.listLast() : [])
  })

  const stats = new StatsService({
    lib: opts.statsLib,
    specTags,
    baseType: opts.baseType,
    listDeviceIds: () => provisioning.listDeviceIds(),
    getDeviceMeta: (id) => provisioning.getDeviceMeta(id),
    getLast: (id) => (snaps ? snaps.getLast(id) : undefined),
    getRealtimeData: (id) => deviceCall(id, (device) => device.getRealtimeData()),
    processAlerts: (dev) => alerts.processThingAlerts(dev),
    logs,
    conf: thingConf
  })

  const logHistory = new LogHistoryService({
    logs,
    getDeviceInfo: (id) => provisioning.getDevice(id),
    statTimeframes: gLibStats.defaults.timeframes,
    conf: thingConf
  })

  const actions = new ActionsService({
    listDevices: () => provisioning.listDevices({ limit: 100000 }),
    validateWriteAction: (dev, action, params) =>
      deviceCall(dev.id, (device) => device.validateWriteAction(action, ...params))
  })
  if (Array.isArray(opts.writeActions)) actions.allowlistActions(opts.writeActions)

  snaps = new SnapsService({
    listDeviceIds: () => provisioning.listDeviceIds(),
    getDeviceMeta: (id) => provisioning.getDeviceMeta(id),
    collectSnap: (id) => deviceCall(id, (device) => device.getSnap()),
    processAlerts: (dev) => alerts.processThingAlerts(dev),
    saveAlerts: () => alerts.saveAlerts(),
    logs,
    conf: thingConf
  })

  const services = { logs, logHistory, settings, comments, alerts, stats, snaps, actions, provisioning }

  const addlStats = opts.addlStats || [['rtd', thingConf.statsRtdItvMs]]
  const timers = []

  return {
    store,
    db,
    services,
    seeded,
    thingConf,
    deviceCall,
    bindRuntime (runtime) {
      _getDeviceContext = (deviceId) => runtime.getDeviceContext(deviceId)
    },
    startTimers () {
      snaps.start()
      timers.push(
        setInterval(() => { logs.rotateLogs().catch((e) => debug('rotateLogs: %s', e.message)) }, thingConf.rotateLogsItvMs),
        setInterval(() => { logs.refreshLogsCache().catch((e) => debug('refreshLogsCache: %s', e.message)) }, thingConf.refreshLogsCacheItvMs)
      )
      for (const [tf, itvMs] of addlStats) {
        timers.push(setInterval(() => {
          // `stat-rtd` returns before fireTime is read, which is why the
          // default set never needed one; every other cadence reaches
          // buildStatsForKey, where a missing fireTime throws on each tick.
          Promise.resolve(stats.buildStats(`stat-${tf}`, new Date())).catch((e) => debug('stat-%s: %s', tf, e.message))
        }, itvMs))
      }
      for (const [tf, ms] of _timeframeIntervals()) {
        timers.push(setInterval(() => {
          Promise.resolve(stats.buildStats(`stat-${tf}`, new Date())).catch((e) => debug('stat-%s: %s', tf, e.message))
        }, ms))
      }
      for (const timer of timers) timer.unref()
    },
    async stop ({ runtime } = {}) {
      snaps.stop()
      for (const timer of timers) clearInterval(timer)
      timers.length = 0
      // Cancelling the timers only stops new work. A collection already in
      // flight still holds a device and still wants to write its result, so
      // let it finish before the runtime closes the connection underneath it
      // and the store closes under the write.
      await snaps.drain()
      // The store closes even if the runtime fails to stop: leaving it open
      // holds the storeDir, and the next boot of the same workerId then fails
      // on a lock rather than on the original error.
      try {
        if (runtime) await runtime.stop()
      } finally {
        await closeStore()
      }
    }
  }
}

module.exports = { createWorkerInfra, THING_CONF_DEFAULTS }
