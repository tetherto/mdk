'use strict'

// Fixed defaults for the benchmark harness — as opposed to
// config/benchmark.config.json, which is the file meant to be edited to size
// a run (hardware, workers, ceiling). Values here don't vary per
// run and rarely need editing — the one exception is
// RUN_REPRODUCIBILITY.soakMs, bumped for a real (>= 24h) growth/leak claim.

const path = require('path')

// Every worker family under backend/workers/miners, keyed by the package
// name (without the @tetherto/ scope) — the only `type` values a
// config.workers[] entry may use. Each package is a directory-loaded Worker
// Plugin that bootWorker hosts on WorkerRuntimeV2 from `pkgDir`; its mock
// exposes the supported models (`TYPES`) and auth default
// (`extraCliOptions.password.default`), read here instead of duplicated in
// the benchmark config.
const WORKER_PACKAGES = ['mdk-worker-avalon']

const WORKER_REGISTRY = Object.fromEntries(
  WORKER_PACKAGES.map((type) => {
    const pkg = `@tetherto/${type}`
    const mock = require(`${pkg}/mock/server`)
    return [type, {
      pkgDir: path.dirname(require.resolve(`${pkg}/package.json`)),
      mock,
      models: mock.types,
      defaultPassword: mock.defaultPassword
    }]
  })
)

// Alert induction per worker type. A WorkerRuntimeV2 package has no alerts
// service (the Worker-infra surface left with the V1 shape), so no in-repo
// miner family can trip an alert for the harness to time: the alerts path
// reports `rulesCount: 0` and empty latency rows until a family with alerts
// is benchmarked. Kept as a map so a V1 family can declare its thresholds
// here again (`{ devicePrefix, alerts: { <alert>: { params } } }`).
const ALERT_INDUCTION = {}

const DEFAULT_WORKER_TYPE = 'mdk-worker-avalon'
const DEFAULT_MODEL = 'a1346'

const MOCK_PORT_RANGE = { min: 20000, max: 60000 }

// stats.service.js falls back to 500 internally when thing.thingRtdConcurrency
// is omitted; not part of WORKER_CONF_DEFAULTS, so mirrored here only for
// display/load-shape purposes — never passed to the worker itself.
const DEFAULT_THING_RTD_CONCURRENCY = 500

// Fixed harness topology — every profile boots on loopback, discovered
// locally (no DHT topic), namespaced under the same data root.
const HOST = '127.0.0.1'
const DISCOVERY = 'local'
const ROOT = '.mdk-data'

const KERNEL_DEFAULTS = {
  telemetryPullMs: 10000,
  healthPingMs: 5000,
  statePullMs: 20000,
  alertRulesCount: 0
}

// Benchmark-tuned cadence/timeout knobs, faster than the device kit's
// defaults (backend/core/mdk-worker/lib/kit/services/snaps.service.js:
// collectSnapsItvMs 60000, storeSnapItvMs 300000, collectSnapTimeoutMs
// 120000, thingQueryConcurrency 25) so a run produces enough snap cycles to
// measure without a real multi-minute soak. bootWorker
// (lib/site.js) passes this whole object as `conf.thing`, so it's both
// what actually boots and the input to reporting/derived math (e.g.
// headroomRatio) — the two must stay the same object, never drift apart.
const WORKER_CONF_DEFAULTS = {
  collectSnapsItvMs: 10000,
  rotateLogsItvMs: 60000,
  refreshLogsCacheItvMs: 30000,
  statsRtdItvMs: 5000,
  thingQueryConcurrency: 100,
  storeSnapItvMs: 20000,
  collectSnapTimeoutMs: 2000,
  logKeepCount: 3
}

// A Worker's per-device log cache (LogsService._logCache, backend/core/mdk-worker/lib/kit/services/logs.service.js)
// only gets a device's key once that device has taken its first snap
// (creates the log) *and* the next refreshLogsCache tick has run (loads it
// into the cache) — so the cache ramps from empty to ~deviceCount-proportional
// over roughly this long after boot. Used to warm up ResourceSampler's RSS
// slope (lib/metrics.js) past that ramp, so a bigger device count doesn't
// read as a bigger "leak" just because the cache took longer to fill.
const WORKER_LOG_CACHE_WARMUP_MS = WORKER_CONF_DEFAULTS.collectSnapsItvMs + WORKER_CONF_DEFAULTS.refreshLogsCacheItvMs

// Per-device RPC timeout the vendor-protocol layer actually waits on for a
// live device round trip (the device kit's Thing base class: `conf.timeout ||
// 10000`, sourced from thing.miner.timeout — see
// backend/core/mdk-worker/lib/kit/things/thing.js). Deliberately separate from
// WORKER_CONF_DEFAULTS.collectSnapTimeoutMs above: that one only bounds
// SnapsService's periodic background collection cycle, never an on-demand
// pullTelemetry()/sendCommand() call, so it's the wrong number for anything
// describing a live request hanging against an unreachable device. bootWorker
// (lib/site.js) sets thing.miner.timeout to this value explicitly rather
// than leaving it to mdk-core's implicit fallback, and
// processes/run-process.js's device-outage drill uses the same constant for
// its analytical hung-device worst case — so the value that's actually
// applied and the value the report cites are always the same one.
const MINER_DEVICE_TIMEOUT_MS = 10000

// The one app every profile run mounts — generic across any
// device family (fans out mdkClient.listWorkers()/pullTelemetry, see its
// controller), so it never needs to vary per config.workers entry.
const GATEWAY_PLUGIN_DIR = path.join(__dirname, '..', 'plugin', 'fleet-summary')

const GATEWAY_DEFAULTS = {
  requestPath: '/api/fleet/summary',
  deviceTelemetryPath: (deviceId) => `/api/fleet/device/${deviceId}/telemetry`,
  deviceActionPath: (deviceId) => `/api/fleet/device/${deviceId}/action`,
  deviceAlertsPath: (deviceId) => `/api/fleet/device/${deviceId}/alerts`,
  // The Gateway's default rate limit (300 requests/min per client IP, see
  // backend/core/gateway/workers/lib/security.js) caps one client, not the
  // Gateway. This harness is a single loopback client driving deliberate
  // load, so the limiter would measure itself rather than the Gateway; it is
  // switched off here and the report says so.
  rateLimit: false,
  // Devices whose alerts are polled through the Gateway (spread evenly across
  // the fleet). Per-device HTTP polling of a whole large fleet once a second
  // would itself be the dominant Gateway load during the checklist.
  alertSampleSize: 50
}

// Run-reproducibility knobs: sample counts, soak duration, resource-sampling
// cadence, and read/action load shape — recorded verbatim into every
// report's "Run reproducibility" section. Bump soakMs here for a real (>=
// 24h) growth/leak claim; everything else is sized for fast sweeps/CI.
const RUN_REPRODUCIBILITY = {
  n: 1000,
  nMinimumRecommended: 100,
  soakMs: 60000,
  soakMinimumMsForGrowthClaims: 86400000, // 24h
  resourceSampleIntervalMs: 250,
  readLoadConcurrency: 1000,
  readLoadDurationMs: 3000,
  actionType: 'setPowerMode',
  actionParams: { mode: 'normal' },
  // Site write path (runRoutineActions / runFleetAction / runCapacityRamp in
  // lib/load.js). Models what a site does rather than flooding the Kernel:
  //
  // Routine commands through the Gateway at the production Gateway's own
  // per-client limit (300 requests/min = 5/s, see GATEWAY_DEFAULTS.rateLimit),
  // each polled until it executes: accept, execution and end-to-end latency.
  routineActionRatePerSec: 5,
  routineActionDurationMs: 30000,
  // Poll interval for the routine commands in flight (one shared
  // getCommandStatusBatch loop): short enough to see the terminal state long
  // before the Kernel's ~5 s verification write restamps updatedAt.
  routineActionPollMs: 20,
  // A fleet-wide change: one command to every device at once, repeated, both
  // as individual sendCommand calls and as sendCommandBatch per Worker.
  fleetActionReps: 3,
  fleetActionPollMs: 100,
  fleetActionTimeoutMs: 120000,
  fleetActionCooldownMs: 10000,
  // The Kernel refuses a command.request-batch naming more device ids
  // (ERR_PAYLOAD_DEVICE_IDS_TOO_MANY), so batches are split to this size.
  batchMaxDeviceIds: 1000,
  // Command ids per getCommandStatusBatch call (routine and fleet-wide polls).
  // Not a separate Kernel limit: command.status-batch has the same 1,000-id cap
  // as request-batch (LIMITS.commandBatch in backend/core/protocol/schemas.js,
  // ERR_PAYLOAD_COMMAND_IDS_TOO_MANY). Half of it is the harness's own pick:
  // the Kernel reads each status in turn, so a smaller chunk keeps any one
  // reply short. Must stay <= 1000.
  statusBatchMaxCommandIds: 500,
  // Kernel accept capacity: open-loop direct sendCommand at each rate, stopping
  // after the first step that is no longer sustainable (THRESHOLDS.capacityP99Ms).
  capacityRampRatesPerSec: [50, 100, 200, 300, 400, 500, 600, 800, 1000],
  capacityRampStepMs: 10000,
  capacityRampCooldownMs: 8000,
  // Failure behaviour drills (see runFailureDrills in processes/run-process.js)
  // — real kill+restart/outage induction, run once after the steady-state
  // checklist finishes. Off by default in fast paths (the smoke test
  // overrides this false) since each drill adds real wall-clock time.
  runFailureDrills: true,
  // Every drill deadline counts from the kill. A 5,000-device Worker has
  // taken about 13s to come back READY on a developer workstation.
  workerRestartTimeoutMs: 30000,
  kernelRestartTimeoutMs: 30000,
  // How long after a Worker or Kernel kill the drill keeps waiting for a
  // real device read to succeed again (READY is not the same as serving).
  restartServingTimeoutMs: 60000,
  // How long after the mocks are killed the outage drill keeps reading until
  // every channel fails (the cached channels need about 5s), and how long
  // after they restart it waits for a read to succeed again.
  outageDetectTimeoutMs: 30000,
  outageRecoveryTimeoutMs: 30000,
  recoveryPollIntervalMs: 250
}

// Pass/fail bars evaluateThresholds() (lib/report.js) judges a run against —
// headroom, action e2e p99, fleet-wide action, action accept capacity, steady
// CPU, rejects+timeouts, RSS slope.
const THRESHOLDS = {
  headroomGreenBelow: 0.7,
  headroomAmberBelow: 1.0,
  // Routine command through the Gateway, submit -> executed on the device
  // (the template's "Action e2e p99" row).
  actionE2eP99GreenMs: 500,
  actionE2eP99AmberMs: 2000,
  // Fleet-wide change: every device has executed it (the slower of the
  // individual and per-Worker batch runs, worst repeat). A curtailment-style
  // response target; set your site's own.
  fleetActionGreenMs: 60000,
  fleetActionAmberMs: 120000,
  // Kernel accept capacity: the highest sustainable direct submit rate. A step
  // is sustainable when its accept p99 stays within capacityP99Ms with nothing
  // rejected or timed out, it actually sent at least capacityOfferedMinRatio of
  // its commands (an event-loop stall can leave some unsent), and accepts/s kept
  // up with at least capacityAcceptedMinRatio of the offered rate (both over
  // the send window). See runCapacityRamp in lib/load.js. Green at >= the
  // target (expected peak command rate x headroom: 10/s x 5 by default), amber
  // at >= half of it.
  capacityP99Ms: 2000,
  capacityOfferedMinRatio: 0.95,
  capacityAcceptedMinRatio: 0.9,
  actionCapacityTargetPerSec: 50,
  steadyCpuPctOfOneCore: 80,
  rejectPlusTimeoutMax: 0,
  // The template's own pass/fail table defines 3 tiers here (green `0`,
  // amber `< _`, red otherwise) — this is that amber ceiling. Scaled to the
  // volume actually attempted (reads + actions, across both the steady
  // single-request phase and the deliberately oversaturated read-load
  // phase — see RUN_REPRODUCIBILITY.readLoadConcurrency) rather than a
  // fixed count, so a run's tolerance for saturation-induced attrition
  // scales with how many requests it drove. 1% is a starting point for
  // "a few stragglers under deliberate overload", not "the system is
  // actually failing" — tune per site if it proves too loose/tight.
  rejectPlusTimeoutAmberPctOfAttempted: 0.01,
  // ResourceSampler.rssSlopeMiBPerHour() (lib/metrics.js) extrapolates the
  // post-warmup RSS delta up to a per-hour rate. Below the 24h soak minimum
  // this can never fail the run outright (evaluateThresholds demotes red to
  // amber whenever the soak is shorter than that — see isIndicativeSoak in
  // lib/report.js), so the number below only decides whether a short/CI
  // run's report reads amber or green; it isn't a leak-detection bar until a
  // real >= 24h soak is run.
  //
  // Calibrated empirically, not guessed: at RUN_REPRODUCIBILITY's own
  // defaults against the example config's 15-device profile, 3 independent
  // runs' post-warmup slope (after WORKER_LOG_CACHE_WARMUP_MS) peaked around
  // 5100-5510 MiB/h on the Kernel process and 3980-4160 MiB/h on a Worker —
  // real, legitimate growth from in-flight request/queue state under that
  // much concurrent load (peakQueueDepth reaches the full
  // readLoadConcurrency), not a leak. ~3x that observed ceiling, rounded, so
  // a normal load-driven run reads green/amber and amber still means
  // something rather than firing on every run.
  //
  // This number is a function of the run's total elapsed wall-clock time,
  // not just its load shape — the same absolute in-flight-state growth
  // extrapolates to a bigger MiB/h rate the shorter that window is (an
  // earlier version of this calibration, done before the sequential
  // telemetry-latency loop above was capped at Math.min(rr.n, 50), measured
  // ~1770-1970 MiB/h on Kernel over that longer ~400s window — same
  // underlying growth, ~3x smaller rate). Re-derive if RUN_REPRODUCIBILITY's
  // load knobs, the profile's device counts, or runChecklist's own control
  // flow (anything that changes how long a profile run actually takes)
  // change meaningfully.
  rssSlopeFlatMiBPerHour: 18000,
  // The bar a real >= 24h soak is held to. The 18000 above is calibrated for
  // short runs, where in-flight load state is still growing and extrapolates
  // to huge per-hour rates; applied to a full soak it let a steady 1 GiB/h
  // leak (~24 GiB/day) read green. Over 24h, load-driven state has plateaued,
  // so sustained growth is the leak signal: 10 MiB/h is ~240 MiB/day per
  // process, which a long-running site cannot absorb for weeks. A starting
  // point: tune per site from a soak of a known-good build.
  rssSlopeLeakMiBPerHour: 10
}

module.exports = {
  WORKER_REGISTRY,
  ALERT_INDUCTION,
  DEFAULT_WORKER_TYPE,
  DEFAULT_MODEL,
  MOCK_PORT_RANGE,
  DEFAULT_THING_RTD_CONCURRENCY,
  WORKER_CONF_DEFAULTS,
  WORKER_LOG_CACHE_WARMUP_MS,
  MINER_DEVICE_TIMEOUT_MS,
  HOST,
  DISCOVERY,
  ROOT,
  KERNEL_DEFAULTS,
  GATEWAY_PLUGIN_DIR,
  GATEWAY_DEFAULTS,
  RUN_REPRODUCIBILITY,
  THRESHOLDS
}
