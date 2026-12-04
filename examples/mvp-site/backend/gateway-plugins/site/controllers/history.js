'use strict'

const { loadSite, requestClient, pullPoolStatsHistory } = require('./utils')

const ONE_HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
// The store's sampling step for the same minute grid. It goes in pairs with
// MINUTE_MS: the store samples at these steps from a whole minute, and
// onMinuteGrid rounds each sample back to its MINUTE_MS mark.
const GRID_GRANULARITY = '1m'
// The contract metric a stored meter's power history is read from (W).
const ACTIVE_POWER = 'active_power'
// How long the site power total carries a meter's last reading across marks it
// has none for: past a tail-log's write interval (5 min by default), short
// enough that a meter which stopped reporting drops out of the total.
const CARRY_MS = 10 * MINUTE_MS

// Historical time-series, all persisted by the real workers:
//   power         — site powermeter series: a contract meter's (SATEC on
//                   WorkerRuntimeV2) `active_power` from its Worker's telemetry
//                   store (a per-meter snapshot over the range), as it keeps no tail-log;
//                   any other meter's tail-log (telemetry.pull 'logs' on thing-5m)
//   temperature   — Seneca sensor tail-log (snap.stats.temp_c)
//   hashrate      — pool stats-history (telemetry.pull 'ext_data' key 'stats-history',
//                   or the `stats_history` channel on contract-only pool workers),
//                   the pool worker's persisted stats series
//   site-hashrate — miner tail-logs (snap.stats.hashrate_mhs), summed across
//                   all miners
//
// The unit each one is read and returned in. Every metric answers from two
// places — an early return for no devices, and the series itself — so stating
// it once here is what keeps the two in step. Values are passed through in the
// unit the worker stored them in, never rescaled: `hashrate` is the H/s every
// pool contract declares, `site-hashrate` the MH/s of snap.stats.hashrate_mhs.
// Also the list of metrics this route serves (see ERR_UNKNOWN_METRIC below),
// so a metric cannot be added without saying what it is measured in.
//
// A Map rather than an object: the keys are the `metric` query values the
// route's schema declares, which are kebab-case and so cannot all be written
// as identifiers, and a Map answers for its own entries only — an object would
// have to screen out the Object.prototype names a query string can also send.
const UNITS = new Map([
  ['hashrate', 'H/s'],
  ['site-hashrate', 'MH/s'],
  ['power', 'W'],
  ['temperature', '°C']
])

// Summed series (power, site-hashrate): each reader returns one device's
// readings on the minute grid (onMinuteGrid), and totalOnGrid adds the
// devices' series into the chart's. A device whose pull fails — a Worker gone
// down since loadSite, the client unavailable — gives an empty series rather
// than failing the route, as utils.js's contract adapters do. A refusal of
// the caller's token or roles still fails it, so the UI can sign in again
// instead of drawing an empty chart.

// The refusals the mdk client raises (its REFUSAL).
const REFUSAL = /^ERR_KERNEL_(ACTION_FORBIDDEN|TOKEN_REQUIRED|TOKEN_INVALID|ACTOR_INVALID)\b/
const noSeriesUnlessRefused = (err) => {
  if (REFUSAL.test(String((err && (err.code || err.message)) || err))) throw err
  return null
}

// Contract meters (SATEC on WorkerRuntimeV2) keep no tail-log: their Worker
// polls `active_power` into its telemetry store. The snapshot query is
// addressed to one meter (a deviceId) rather than its whole Worker
// (pullSnapshot), so the Kernel checks `devices: read` on that meter alone and
// a caller allowed only some of a Worker's meters still reads theirs.
// GRID_GRANULARITY from a whole minute has the store return at most the
// reading nearest each minute mark, which bounds the answer however wide the
// range is (as the tail-log read's `limit` does). A Worker that cannot answer
// (store off, a range of more steps than the store samples) returns
// { error }: no points.
const pullStoreSeries = async (mdkClient, meter, { start, end }) => {
  const snap = await mdkClient.pullTelemetry(meter.id, {
    type: 'snapshot',
    metrics: [ACTIVE_POWER],
    from: Math.floor(start / MINUTE_MS) * MINUTE_MS,
    to: end,
    granularity: GRID_GRANULARITY
  }).catch(noSeriesUnlessRefused)
  const device = snap && snap.devices && snap.devices[meter.id]
  const series = device && device.metrics && device.metrics[ACTIVE_POWER]
  return onMinuteGrid((series && series.points) || [])
}

// A device's snapshot tail-log (thing-5m); `read` takes the value from a
// snap's stats. The Worker logs an unreachable device as an offline snap
// ({ success: false, stats: { status: 'offline' } }, with no readings): that
// is the device down, so 0, and the total drops at once instead of carrying
// its last reading. A snap whose read failed on a device still online
// (`status: 'error'`) or a field missing from a snap is a gap.
const pullLogSeries = async (mdkClient, device, { start, end }, read) => {
  const tel = await mdkClient.pullTelemetry(device.id, {
    type: 'logs', key: 'thing-5m', tag: device.id, start, end, limit: 5000
  }).catch(noSeriesUnlessRefused)
  return onMinuteGrid(((tel && tel.logs) || [])
    .filter((e) => e && e.snap && e.snap.stats)
    .map((e) => ({ ts: e.ts, value: isOfflineSnap(e.snap) ? 0 : read(e.snap.stats) })))
}

const isOfflineSnap = (snap) => snap.stats.status === 'offline'

// A reading's value as a number. A numeric string ('400') counts, as the
// Number() these readers used before read it; null, '' and anything
// non-numeric give NaN, which onMinuteGrid leaves as a gap.
const toReading = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN

// One device's readings on the minute grid. Each device is read on its own
// clock, so exact timestamps never line up across devices: a reading goes to
// its nearest minute mark, and when two share a mark the one nearer to it
// wins (the later one on a tie). That does not depend on the order the points
// come in — the store answers oldest first, the tail-log newest first.
// A point with no finite value — a failed stored reading ({ error }), or a
// missing or non-numeric one — is a gap, not a zero reading.
const onMinuteGrid = (points) => {
  const byMark = new Map()
  for (const p of points) {
    const value = toReading(p.value)
    if (!Number.isFinite(value)) continue
    const mark = Math.round(p.ts / MINUTE_MS) * MINUTE_MS
    const held = byMark.get(mark)
    const nearer = !held || Math.abs(p.ts - mark) < Math.abs(held.ts - mark) ||
      (Math.abs(p.ts - mark) === Math.abs(held.ts - mark) && p.ts > held.ts)
    if (nearer) byMark.set(mark, { ts: p.ts, value })
  }
  return [...byMark].map(([ts, p]) => ({ ts, value: p.value }))
}

// Add per-device series into one, a point per mark any device has, inside
// [start, end] (a reading rounds to a mark up to 30 s away, and the store is
// sampled from the minute at or before `start`). A device with no reading at
// a mark counts at its last reading for up to CARRY_MS: a missed poll or a
// tail-log written every few minutes is not zero. A device counts nothing
// before its first reading or once its last is older than CARRY_MS. One
// device's own series has only its own marks, so its gaps stay gaps.
const totalOnGrid = (series, { start, end }) => {
  const marks = [...new Set(series.flatMap((s) => s.map((p) => p.ts)))].sort((a, b) => a - b)
  const byMark = series.map((s) => new Map(s.map((p) => [p.ts, p.value])))
  const last = [] // per device: its latest { ts, value } at or before the mark
  return marks.map((ts) => {
    let value = 0
    byMark.forEach((values, i) => {
      if (values.has(ts)) last[i] = { ts, value: values.get(ts) }
      if (last[i] && ts - last[i].ts <= CARRY_MS) value += last[i].value
    })
    return { ts, value }
  }).filter((p) => p.ts >= start && p.ts <= end)
}

// Read as the signed-in user, so they see only the devices their roles let them read.
// `ctx` is a test-only seam — see utils.js requestClient.
module.exports = async (req, ctx) => {
  const mdkClient = requestClient(req, ctx)
  const metric = (req.query && req.query.metric) || 'hashrate'
  if (!UNITS.has(metric)) throw new Error('ERR_UNKNOWN_METRIC')

  const now = Date.now()
  const end = Number(req.query && req.query.end) || now
  const start = Number(req.query && req.query.start) || (end - ONE_HOUR_MS)
  if (start >= end) throw new Error('ERR_INVALID_DATE_RANGE')

  const { byFamily, pools } = await loadSite(mdkClient)

  if (metric === 'power') {
    const siteMeters = (byFamily['power-meter'] || []).filter((t) => t.info && t.info.pos === 'site')
    if (!siteMeters.length) return { metric, unit: UNITS.get(metric), log: [] }

    const deviceId = req.query && req.query.deviceId
    const meters = deviceId && deviceId !== 'site-aggregate'
      ? siteMeters.filter((t) => t.id === deviceId)
      : siteMeters
    if (deviceId && deviceId !== 'site-aggregate' && !meters.length) {
      throw new Error('ERR_UNKNOWN_DEVICE_ID')
    }

    const range = { start, end }
    const perMeter = await Promise.all(meters.map((meter) => meter.hasTelemetryStore
      ? pullStoreSeries(mdkClient, meter, range)
      : pullLogSeries(mdkClient, meter, range, (stats) => stats.power_w)))

    const log = totalOnGrid(perMeter, range)
    return {
      metric,
      unit: UNITS.get(metric),
      deviceId: deviceId && deviceId !== 'site-aggregate' ? deviceId : 'site-aggregate',
      log
    }
  }

  if (metric === 'temperature') {
    const sensors = byFamily.sensor || []
    if (!sensors.length) return { metric, unit: UNITS.get(metric), log: [] }

    const deviceId = req.query && req.query.deviceId
    const selected = deviceId && deviceId !== 'site-aggregate'
      ? sensors.filter((t) => t.id === deviceId)
      : sensors
    if (deviceId && deviceId !== 'site-aggregate' && !selected.length) {
      throw new Error('ERR_UNKNOWN_DEVICE_ID')
    }

    const byTs = new Map()
    const counts = new Map()
    await Promise.all(selected.map(async (device) => {
      const tel = await mdkClient.pullTelemetry(device.id, {
        type: 'logs', key: 'thing-5m', tag: device.id, start, end, limit: 5000
      })
      for (const e of ((tel && tel.logs) || [])) {
        if (!e || !e.snap || !e.snap.stats) continue
        const value = Number(e.snap.stats.temp_c) || 0
        byTs.set(e.ts, (byTs.get(e.ts) || 0) + value)
        counts.set(e.ts, (counts.get(e.ts) || 0) + 1)
      }
    }))

    const aggregate = deviceId == null || deviceId === 'site-aggregate'
    const log = [...byTs.entries()]
      .map(([ts, value]) => ({
        ts,
        value: aggregate && counts.get(ts) > 1 ? value / counts.get(ts) : value
      }))
      .sort((a, b) => a.ts - b.ts)
    return {
      metric,
      unit: UNITS.get(metric),
      deviceId: deviceId && deviceId !== 'site-aggregate' ? deviceId : 'site-aggregate',
      log
    }
  }

  if (metric === 'site-hashrate') {
    const miners = byFamily.miner || []
    if (!miners.length) return { metric, unit: UNITS.get(metric), log: [] }

    const deviceId = req.query && req.query.deviceId
    const selected = deviceId && deviceId !== 'site-aggregate'
      ? miners.filter((t) => t.id === deviceId)
      : miners
    if (deviceId && deviceId !== 'site-aggregate' && !selected.length) {
      throw new Error('ERR_UNKNOWN_DEVICE_ID')
    }

    // Snap timestamps never align across devices: the same minute grid and
    // per-device carry as the power total, so the sum is the site total, not a
    // sawtooth. A snap with neither hashrate is a gap, not 0 MH/s.
    const range = { start, end }
    const perDevice = await Promise.all(selected.map((device) => pullLogSeries(mdkClient, device, range, (stats) => {
      const hr = stats.hashrate_mhs || {}
      return Number(hr.t_5m) || Number(hr.avg)
    })))

    const log = totalOnGrid(perDevice, range)

    return {
      metric,
      unit: UNITS.get(metric),
      deviceId: deviceId && deviceId !== 'site-aggregate' ? deviceId : 'site-aggregate',
      log
    }
  }

  // hashrate
  if (!pools.length) return { metric, unit: UNITS.get(metric), log: [] }

  const deviceId = req.query && req.query.deviceId
  const selectedPools = deviceId
    ? pools.filter((p) => p.deviceId === deviceId)
    : pools
  if (deviceId && !selectedPools.length) throw new Error('ERR_UNKNOWN_DEVICE_ID')

  const byTs = new Map()
  await Promise.all(selectedPools.map(async (pool) => {
    const entries = await pullPoolStatsHistory(mdkClient, pool.deviceId, { start, end })
    for (const e of entries) {
      if (!e || !Array.isArray(e.stats) || !e.stats[0]) continue
      const value = Number(e.stats[0].hashrate) || 0
      byTs.set(e.ts, (byTs.get(e.ts) || 0) + value)
    }
  }))

  const log = [...byTs.entries()]
    .map(([ts, value]) => ({ ts, value }))
    .sort((a, b) => a.ts - b.ts)
  return {
    metric,
    unit: UNITS.get(metric),
    deviceId: deviceId || 'site-aggregate',
    log
  }
}
