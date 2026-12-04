// Shared parse / compile / size / match logic for mdk-site-sizing.
// Zero-dependency. The CLI wrappers and the held-out eval all import this.

// Mirrors THRESHOLDS in backend/tests/benchmark/lib/constants.js. Runs compiled
// before the site write path landed (no `latencies.actionE2e`) were judged on a
// 2000 ms flood-submit p99 bar instead of the action rows below; their status is
// kept as recorded.
export const THRESHOLDS = {
  headroomGreenBelow: 0.7,
  headroomAmberBelow: 1.0,
  actionE2eP99GreenMs: 500,
  actionE2eP99AmberMs: 2000,
  fleetActionGreenMs: 60000,
  fleetActionAmberMs: 120000,
  capacityP99Ms: 2000,
  actionCapacityTargetPerSec: 50,
  steadyCpuPctOfOneCore: 80
}

// The "Recommended operating envelopes" table in
// docs/guides/deployment/benchmark-results.md: half the largest green
// devices-per-Worker profile. The sizer never recommends more devices per
// Worker than this, even where a denser profile measured green, so the Skill
// never promises more than the published page does.
export const RECOMMENDED = {
  maxDevicesPerWorker: 1000
}

export const FAMILIES = [
  {
    type: 'mdk-worker-whatsminer',
    aliases: ['whatsminer', 'whatsminers', 'microbt'],
    models: ['m56s', 'm50s', 'm30s', 'm60']
  },
  {
    type: 'mdk-worker-antminer',
    aliases: ['antminer', 'antminers', 'bitmain'],
    models: ['s19xp', 's19 xp', 's19', 's21']
  },
  {
    type: 'mdk-worker-avalon',
    aliases: ['avalon', 'avalons', 'canaan'],
    models: ['a1346']
  }
]

const ONES = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, handful: 5
}

const TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90
}

const STATUS_RANK = { green: 0, amber: 1, red: 2 }

export function typeKey (workers) {
  return [...new Set((workers || []).map((w) => w.type).filter(Boolean))].sort().join(',')
}

export function familyForAlias (token) {
  const t = String(token || '').toLowerCase().replace(/\s+/g, '')
  for (const fam of FAMILIES) {
    if (fam.type === token) return fam
    if (fam.aliases.some((a) => a.replace(/\s+/g, '') === t)) return fam
    if (fam.models.some((m) => m.replace(/\s+/g, '') === t)) return fam
  }
  return null
}

function parseNumberPhrase (raw) {
  if (raw == null) return null
  const text = String(raw).toLowerCase().replace(/,/g, '').trim()
  if (!text) return null
  const numeric = Number(text)
  if (Number.isFinite(numeric)) return numeric
  if (ONES[text] != null) return ONES[text]
  if (TENS[text] != null) return TENS[text]
  const hundred = text.match(/^(one|two|three|four|five|six|seven|eight|nine)\s+hundred$/)
  if (hundred) return ONES[hundred[1]] * 100
  const compound = text.match(/^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[-\s](one|two|three|four|five|six|seven|eight|nine)$/)
  if (compound) return TENS[compound[1]] + ONES[compound[2]]
  return null
}

const NUMBER_TOKEN = String.raw`\b(?:\d[\d,]*|two\s+hundred|three\s+hundred|four\s+hundred|five\s+hundred|six\s+hundred|seven\s+hundred|eight\s+hundred|nine\s+hundred|one\s+hundred|twenty(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|thirty(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|forty(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|fifty(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|sixty(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|seventy(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|eighty(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|ninety(?:[-\s](?:one|two|three|four|five|six|seven|eight|nine))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|handful)\b`

function normalizeModel (raw) {
  if (!raw) return null
  return String(raw).toLowerCase().replace(/\s+/g, '')
}

export function parseSiteDescription (text) {
  const src = String(text || '').replace(/\s+/g, ' ').trim()
  const devices = []
  const pairedSpans = []

  const familyAlt = FAMILIES
    .map((f) => {
      const alts = f.aliases.join('|')
      return `(?:${alts})s?(?:\\s+(?:${alts})s?)?`
    })
    .join('|')
  const modelAlt = FAMILIES.flatMap((f) => f.models).map((m) => m.replace(/\s+/g, '\\s*')).join('|')
  const pairRe = new RegExp(
    `(${NUMBER_TOKEN})\\s+(?:of\\s+)?\\b(${familyAlt})\\b(?:\\s+(${modelAlt})\\b)?`,
    'gi'
  )

  for (const m of src.matchAll(pairRe)) {
    const count = parseNumberPhrase(m[1])
    // Normalize stacked same-family aliases (e.g. "Canaan Avalon") by reading the first word.
    const firstWord = m[2].trim().split(/\s+/)[0]
    const fam = familyForAlias(firstWord) || familyForAlias(firstWord.replace(/s$/i, ''))
    if (count == null || !fam) continue
    pairedSpans.push([m.index, m.index + m[0].length])
    devices.push({ type: fam.type, model: normalizeModel(m[3]) || defaultModel(fam), count })
  }

  const modelRe = new RegExp(`(${NUMBER_TOKEN})\\s+(${modelAlt})\\b`, 'gi')
  for (const m of src.matchAll(modelRe)) {
    if (pairedSpans.some(([start, end]) => m.index >= start && m.index < end)) continue
    const count = parseNumberPhrase(m[1])
    const fam = familyForAlias(normalizeModel(m[2]))
    if (count == null || !fam) continue
    devices.push({ type: fam.type, model: normalizeModel(m[2]), count })
  }

  const mentioned = new Set()
  for (const fam of FAMILIES) {
    const re = new RegExp(`\\b(?:${fam.aliases.join('|')})s?\\b`, 'i')
    if (re.test(src)) mentioned.add(fam.type)
  }

  const represented = new Set(devices.map((d) => d.type))
  for (const type of mentioned) {
    if (represented.has(type)) continue
    const fam = FAMILIES.find((f) => f.type === type)
    devices.push({ type, model: defaultModel(fam), count: null })
  }

  let deviceCount = null
  if (!devices.length) {
    const generic = src.match(new RegExp(`(${NUMBER_TOKEN})\\s+(?:miners?|asics?|devices?|boxes|units)\\b`, 'i'))
    if (generic) {
      deviceCount = parseNumberPhrase(generic[1])
      devices.push({ type: 'mdk-worker-whatsminer', model: 'm56s', count: deviceCount, assumed: true })
    }
  } else if (devices.every((d) => d.count == null)) {
    const generic = src.match(new RegExp(`(${NUMBER_TOKEN})\\s+(?:miners?|asics?|devices?|boxes|units)\\b`, 'i'))
    deviceCount = generic ? parseNumberPhrase(generic[1]) : null
    if (devices.length === 1 && deviceCount != null) devices[0].count = deviceCount
  } else if (!devices.some((d) => d.count == null)) {
    deviceCount = devices.reduce((s, d) => s + d.count, 0)
  }

  const cores =
    matchNumber(src, /(\d+)\s*-?\s*core\b/i) ??
    matchNumber(src, /(\d+)\s+physical\s+cores?\b/i) ??
    matchNumber(src, /(\d+)\s+cores?\b/i)

  const ramGiB =
    matchNumber(src, /(\d+(?:\.\d+)?)\s*(?:gi?b)\b/i) ??
    matchNumber(src, /(\d+(?:\.\d+)?)\s*gb\b/i)

  let diskType = null
  if (/\bnvme\b/i.test(src)) diskType = 'nvme'
  else if (/\bsata\b/i.test(src)) diskType = 'sata'
  else if (/\bhdd\b/i.test(src)) diskType = 'hdd'
  else if (/\b(?:sd(?:-card)?|microsd|sd-class)\b/i.test(src)) diskType = 'sd'

  let tier = null
  if (/\bsite[-\s]?server\b/i.test(src)) tier = 'site-server'
  else if (/\bedge\b/i.test(src) || /\b(?:raspberry\s*)?pi\b/i.test(src)) tier = 'edge'
  else if (/\b(?:workstation|laptop|desktop)\b/i.test(src)) tier = 'custom'
  else tier = inferTier({ cpuCoresPhysical: cores, ramGiB, diskType })

  const workerHint =
    matchNumber(src, new RegExp(`(${NUMBER_TOKEN})\\s+worker\\s+processes`, 'i')) ??
    matchNumber(src, new RegExp(`(${NUMBER_TOKEN})\\s+workers\\b`, 'i'))

  return {
    description: src,
    devices,
    deviceCount,
    host: {
      tier,
      cpuCoresPhysical: cores,
      ramGiB,
      diskType
    },
    workerCountHint: workerHint,
    kernels: 1,
    gateways: 1
  }
}

function defaultModel (fam) {
  if (!fam) return null
  if (fam.type === 'mdk-worker-whatsminer') return 'm56s'
  if (fam.type === 'mdk-worker-antminer') return 's19xp'
  return null
}

function matchNumber (src, re) {
  const m = src.match(re)
  return m ? parseNumberPhrase(m[1]) : null
}

export function inferTier (host = {}) {
  if (host.tier) return host.tier
  const cores = host.cpuCoresPhysical
  const ram = host.ramGiB
  const disk = host.diskType
  if (disk === 'sd' || disk === 'hdd') return 'edge'
  if (cores != null && cores <= 8 && ram != null && ram <= 16) return 'edge'
  if ((cores != null && cores >= 16) || (ram != null && ram >= 32) || disk === 'nvme') return 'site-server'
  return null
}

// The harness runs simulated devices in a `mocks` process. It is not part of an
// MDK site, so it is left out of every sum, as the harness report's own site
// aggregate and zero-device baseline do.
function mdkResourceSums (resourceSummary = {}) {
  const summaries = Object.entries(resourceSummary).filter(([key]) => key !== 'mocks').map(([, s]) => s)
  return {
    processes: summaries.length,
    rssSum: summaries.reduce((s, x) => s + (x.avgRssMiB || 0), 0),
    cpuSum: summaries.reduce((s, x) => s + (x.avgCpuPct || 0), 0)
  }
}

const BASELINE_NON_WORKER_PROCESSES = 2 // kernel + gateway

function baselineWorkers (resourceSummary = {}) {
  const workerKeys = Object.keys(resourceSummary).filter((k) => k.startsWith('worker'))
  if (workerKeys.length > 0) return workerKeys.length
  // Fallback if keys are not prefixed: non-mock processes minus kernel & gateway
  const nonMocks = Object.keys(resourceSummary).filter((k) => k !== 'mocks')
  return Math.max(0, nonMocks.length - BASELINE_NON_WORKER_PROCESSES)
}

/**
 * Cost of an MDK site with no devices, fitted from the harness's zero-device
 * baselines: a Kernel, a Gateway and idle Workers, booted beside each run.
 * Least squares on `value = base + perWorker * workers` over every baseline,
 * for RSS and CPU. Null when no report carries a baseline.
 */
export function fitEmptySite (rawProfiles) {
  const points = rawProfiles
    .map((raw) => {
      if (!raw || !raw.zeroDeviceBaseline || !raw.zeroDeviceBaseline.resourceSummary) return null
      const sums = mdkResourceSums(raw.zeroDeviceBaseline.resourceSummary)
      const workers = baselineWorkers(raw.zeroDeviceBaseline.resourceSummary)
      if (workers <= 0) return null
      return { workers, rss: sums.rssSum, cpu: sums.cpuSum }
    })
    .filter(Boolean)
  if (!points.length) return null
  const fit = (key) => {
    const n = points.length
    const mx = points.reduce((s, p) => s + p.workers, 0) / n
    const my = points.reduce((s, p) => s + p[key], 0) / n
    const sxx = points.reduce((s, p) => s + (p.workers - mx) ** 2, 0)
    const perWorker = sxx ? points.reduce((s, p) => s + (p.workers - mx) * (p[key] - my), 0) / sxx : 0
    return { base: round1(my - perWorker * mx), perWorker: round1(perWorker) }
  }
  return { rssMiB: fit('rss'), cpuPct: fit('cpu'), baselines: points.length }
}

function round1 (n) {
  return Math.round(n * 10) / 10
}

export function emptySiteAt (emptySite, workers) {
  if (!emptySite) return null
  return {
    rssSumMiB: emptySite.rssMiB.base + emptySite.rssMiB.perWorker * workers,
    cpuSumPct: emptySite.cpuPct.base + emptySite.cpuPct.perWorker * workers
  }
}

export function fromHarnessReport (raw) {
  if (!raw || typeof raw !== 'object') throw new Error('profile is not an object')
  if (raw.rssSumMiB != null && raw.status && raw.workers) {
    return {
      profileId: raw.profileId,
      tier: raw.tier || raw.hardware?.referenceTier || 'custom',
      hardware: raw.hardware || {},
      deviceCount: raw.deviceCount,
      workerCount: raw.workerCount,
      workers: raw.workers,
      status: raw.status,
      headroomRatio: raw.headroomRatio,
      rssSumMiB: raw.rssSumMiB,
      cpuSumPct: raw.cpuSumPct,
      readP99Ms: raw.readP99Ms,
      actionP99Ms: raw.actionP99Ms,
      actionP99Kind: raw.actionP99Kind ?? (raw.actionP99Ms == null ? null : 'accept'),
      actionCapacityPerSec: raw.actionCapacityPerSec ?? null,
      fleetActionMs: raw.fleetActionMs ?? null,
      fleetActionIncompleteRuns: raw.fleetActionIncompleteRuns ?? null,
      source: raw.source || 'fixture'
    }
  }

  const { rssSum, cpuSum } = mdkResourceSums(raw.resourceSummary)
  return {
    profileId: raw.profileId,
    tier: raw.hardware?.referenceTier || 'custom',
    hardware: raw.hardware || {},
    deviceCount: raw.deviceCount,
    workerCount: raw.workerCount,
    workers: (raw.workersBreakdown || []).map((w) => ({
      type: w.type,
      model: w.model || null,
      deviceCount: w.deviceCount
    })),
    status: raw.verdict?.overall,
    headroomRatio: raw.headroomRatio,
    rssSumMiB: rssSum || null,
    cpuSumPct: cpuSum || null,
    readP99Ms: raw.latencies?.telemetrySingle?.p99Ms ?? raw.latencies?.gatewayTelemetrySingle?.p99Ms,
    ...actionLatencyOf(raw.latencies),
    actionCapacityPerSec: raw.actionCapacity?.capacityPerSec ?? null,
    ...fleetActionOf(raw.fleetActions),
    source: 'measured'
  }
}

// Runs with the site write path report a routine action's submit-to-terminal
// p99 (`actionE2e`). Older runs only have the Kernel accept p99 under a flood
// (`actionSubmit`), which measures queueing, not what an operator waits for.
// The kind travels with the number so the two are never mixed or compared.
function actionLatencyOf (latencies) {
  const e2e = latencies?.actionE2e?.p99Ms
  if (Number.isFinite(e2e)) return { actionP99Ms: e2e, actionP99Kind: 'e2e' }
  const accept = latencies?.actionSubmit?.p99Ms ?? latencies?.gatewayActionSubmit?.p99Ms
  return { actionP99Ms: accept ?? null, actionP99Kind: accept == null ? null : 'accept' }
}

// Fleet-wide action (one command to every device) across modes and repetitions.
// fleetActionMs is the slowest run that finished: the time until the last
// device's command reached a terminal state. A run where some device never
// executed has no time (allExecutedMs null); it is counted in
// fleetActionIncompleteRuns instead of dropped, so a profile with one finished
// and one failed repeat never reads as "all devices done". Both are null on
// runs from before the site write path.
function fleetActionOf (fleetActions) {
  const runs = Array.isArray(fleetActions) ? fleetActions : fleetActions?.runs
  if (!runs?.length) return { fleetActionMs: null, fleetActionIncompleteRuns: null }
  const values = runs.map((r) => r?.allExecutedMs).filter(Number.isFinite)
  return {
    fleetActionMs: values.length ? Math.max(...values) : null,
    fleetActionIncompleteRuns: runs.length - values.length
  }
}

// Site write-path facts measured on one profile. They describe the Kernel under
// that run's load, not a per-device cost, so they are quoted from the covering
// profile rather than scaled or interpolated.
function writePathOf (profile) {
  return {
    actionP99Kind: profile?.actionP99Kind ?? null,
    actionCapacityPerSec: profile?.actionCapacityPerSec ?? null,
    fleetActionMs: profile?.fleetActionMs ?? null,
    fleetActionIncompleteRuns: profile?.fleetActionIncompleteRuns ?? null
  }
}

function fitLinear (points, yKey) {
  const usable = points.filter((p) => p.deviceCount > 0 && Number.isFinite(p[yKey]))
  if (usable.length < 2) {
    const one = usable[0]
    if (!one) return null
    return { base: 0, perDevice: one[yKey] / one.deviceCount }
  }
  const sorted = [...usable].sort((a, b) => a.deviceCount - b.deviceCount)
  const lo = sorted[0]
  const hi = sorted[sorted.length - 1]
  const span = hi.deviceCount - lo.deviceCount
  if (span === 0) return { base: 0, perDevice: lo[yKey] / lo.deviceCount }
  const perDevice = (hi[yKey] - lo[yKey]) / span
  const base = lo[yKey] - lo.deviceCount * perDevice
  return { base, perDevice }
}

const REPEAT_RUN_SUFFIX = /-r\d+$/
const WORST_OF_RUNS = ['headroomRatio', 'rssSumMiB', 'cpuSumPct', 'readP99Ms', 'actionP99Ms', 'fleetActionMs']
// Lower is worse for these, so repeat runs keep the minimum.
const WORST_OF_RUNS_MIN = ['actionCapacityPerSec']

function mergedStatus (statuses) {
  if (statuses.includes('red')) return 'red'
  const counts = {}
  for (const s of statuses) counts[s] = (counts[s] || 0) + 1
  return Object.keys(counts)
    .sort((a, b) => (counts[b] - counts[a]) || (STATUS_RANK[b] - STATUS_RANK[a]))[0]
}

/**
 * Collapse repeat runs of one profile (`cap-10devices-1workers-r1`, `-r2`, ...)
 * into a single entry under the shared id.
 *
 * Any red run makes the profile red: a failure at that size was measured, so a
 * green run beside it is not a supported size. Otherwise the most common status
 * wins, the worse one on a tie. Resource and latency numbers take the worst run,
 * so a merged profile never reads better than any run behind it. `runs` keeps
 * each run's id and status for the reader.
 */
function hardwareKey (hardware) {
  if (!hardware || typeof hardware !== 'object') return ''
  return Object.keys(hardware)
    .filter((k) => k !== 'notes')
    .sort()
    .map((k) => `${k}=${JSON.stringify(hardware[k])}`)
    .join('|')
}

function fleetKey (workers) {
  if (!Array.isArray(workers)) return ''
  return workers
    .map((w) => `${w?.type || ''}:${w?.model || ''}:${w?.deviceCount ?? ''}`)
    .sort()
    .join(',')
}

function slugify (value) {
  return (value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'unknown'
}

function uniqueProfileId (baseId, group, conflicting, usedIds) {
  if (!conflicting) return baseId
  const prefix = `${baseId}-${slugify(group.fleetLabel)}-${slugify(group.hostLabel)}`
  let candidate = prefix
  for (let n = 2; usedIds.has(candidate); n++) {
    candidate = `${prefix}-${n}`
  }
  usedIds.add(candidate)
  return candidate
}

export function mergeRepeatRuns (profiles) {
  const byKey = new Map()
  for (const p of profiles) {
    const baseId = p.profileId.replace(REPEAT_RUN_SUFFIX, '')
    const tier = p.tier || ''
    const hostLabel = tier && tier !== 'custom'
      ? (p.hardware?.cpuModel ? `${tier}-${p.hardware.cpuModel}` : tier)
      : (p.hardware?.cpuModel || tier || 'custom')
    const fleetLabel = typeKey(p.workers)
    const key = [
      tier,
      hardwareKey(p.hardware),
      p.mdkVersion ?? '',
      p.deviceCount ?? '',
      p.workerCount ?? '',
      fleetKey(p.workers),
      baseId
    ].join('::')
    if (!byKey.has(key)) byKey.set(key, { baseId, hostLabel, fleetLabel, runs: [] })
    byKey.get(key).runs.push(p)
  }

  const countByBaseId = new Map()
  for (const group of byKey.values()) {
    countByBaseId.set(group.baseId, (countByBaseId.get(group.baseId) || 0) + 1)
  }
  const usedIds = new Set(
    [...byKey.values()]
      .filter((g) => countByBaseId.get(g.baseId) === 1)
      .map((g) => g.baseId)
  )

  return [...byKey.values()].map((group) => {
    const conflicting = countByBaseId.get(group.baseId) > 1
    const profileId = uniqueProfileId(group.baseId, group, conflicting, usedIds)
    const { runs } = group
    const merged = { ...runs[0], profileId, status: mergedStatus(runs.map((r) => r.status)) }
    for (const key of WORST_OF_RUNS) {
      const values = runs.map((r) => r[key]).filter(Number.isFinite)
      merged[key] = values.length ? Math.max(...values) : null
    }
    for (const key of WORST_OF_RUNS_MIN) {
      const values = runs.map((r) => r[key]).filter(Number.isFinite)
      merged[key] = values.length ? Math.min(...values) : null
    }
    // Unfinished fleet-wide runs add up across repeats: one failed repeat is enough.
    const incomplete = runs.map((r) => r.fleetActionIncompleteRuns).filter(Number.isFinite)
    merged.fleetActionIncompleteRuns = incomplete.length ? incomplete.reduce((a, b) => a + b, 0) : null
    // Repeat runs from before and after the write path landed report different
    // action latencies; keep the e2e one when any run has it.
    const e2eRuns = runs.filter((r) => r.actionP99Kind === 'e2e' && Number.isFinite(r.actionP99Ms))
    if (e2eRuns.length && e2eRuns.length < runs.length) {
      merged.actionP99Ms = Math.max(...e2eRuns.map((r) => r.actionP99Ms))
      merged.actionP99Kind = 'e2e'
    }
    merged.runs = runs.map((r) => ({ profileId: r.profileId, status: r.status }))
    return merged
  })
}

function familySubsets (types) {
  const subsets = []
  for (let mask = 1; mask < (1 << types.length) - 1; mask++) {
    subsets.push(types.filter((_, i) => mask & (1 << i)))
  }
  return subsets
}

/**
 * Profiles for every proper subset of device families in a mixed-fleet run.
 *
 * Each Worker in a run serves one family, so a mixed run measures each family's
 * Workers under the load of the whole site. A run with 2,200 Whatsminers on
 * three Workers beside Antminer and Avalon Workers is evidence for a
 * Whatsminer-only site of up to 2,200 devices on three Workers. The derived
 * profile keeps the run's status, headroom and latencies (they were measured
 * with the full site running), takes that subset's Workers and device count.
 * RSS and CPU are the empty-site cost for the subset's Workers plus its share,
 * by device count, of what the site used above its own empty-site cost.
 * `derivedFrom` names the run. Red runs derive nothing: their failure is not
 * attributable to one family.
 */
export function deriveFamilyProfiles (profiles, emptySite = null) {
  const derived = []
  for (const p of profiles) {
    const types = [...new Set(p.workers.map((w) => w.type))].sort()
    if (types.length < 2 || p.status === 'red' || !p.deviceCount) continue
    for (const subset of familySubsets(types)) {
      const workers = p.workers.filter((w) => subset.includes(w.type))
      const deviceCount = workers.reduce((s, w) => s + (w.deviceCount || 0), 0)
      const share = deviceCount / p.deviceCount
      const siteEmpty = emptySiteAt(emptySite, p.workerCount)
      const subsetEmpty = emptySiteAt(emptySite, workers.length)
      const split = (key) => {
        if (p[key] == null) return null
        if (!siteEmpty) return p[key] * share
        return subsetEmpty[key] + Math.max(0, p[key] - siteEmpty[key]) * share
      }
      derived.push({
        ...p,
        profileId: `${p.profileId}/${subset.map((t) => t.replace('mdk-worker-', '')).join('+')}`,
        deviceCount,
        workerCount: workers.length,
        workers,
        rssSumMiB: split('rssSumMiB'),
        cpuSumPct: split('cpuSumPct'),
        derivedFrom: p.profileId
      })
    }
  }
  return derived
}

// Densest green profile; on a tie in device count, the one with more Workers,
// which is the layout that stays inside the per-Worker recommendation.
function densestGreen (profiles) {
  return profiles
    .filter((p) => p.status === 'green')
    .sort((a, b) => (b.deviceCount - a.deviceCount) || (b.workerCount - a.workerCount))[0]
}

export function compileEnvelope (rawProfiles, { compiledAt = new Date().toISOString(), provenance, sourceLabel } = {}) {
  const merged = mergeRepeatRuns(rawProfiles.map(fromHarnessReport))
  const emptySite = fitEmptySite(rawProfiles)
  const profiles = [...merged, ...deriveFamilyProfiles(merged, emptySite)]
    .sort((a, b) => a.profileId.localeCompare(b.profileId))
  const measured = profiles.some((p) => p.source === 'measured')
  const supportedUpTo = {}
  const formulas = {}

  const groups = new Map()
  for (const p of profiles) {
    const key = `${p.tier}|${typeKey(p.workers)}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(p)
  }

  for (const [key, list] of groups) {
    const densest = densestGreen(list)
    const [tier, types] = key.split('|')
    if (!supportedUpTo[tier]) supportedUpTo[tier] = {}
    supportedUpTo[tier][types || '*'] = densest
      ? { devices: densest.deviceCount, workers: densest.workerCount, profileId: densest.profileId }
      : null
    formulas[key] = {
      rssMiB: fitLinear(list.filter((p) => p.status !== 'red'), 'rssSumMiB'),
      cpuPct: fitLinear(list.filter((p) => p.status !== 'red'), 'cpuSumPct')
    }
  }

  return {
    compiledAt,
    provenance: provenance || {
      kind: measured ? 'measured' : 'fixture',
      note: measured
        ? `Compiled from ${rawProfiles.length} harness reports${sourceLabel ? ` in ${sourceLabel}` : ''}.`
        : 'Fixture envelope: these numbers were written by hand, not measured.'
    },
    thresholds: THRESHOLDS,
    recommendations: RECOMMENDED,
    emptySite,
    profiles,
    supportedUpTo,
    formulas
  }
}

function scaleFrom (profile, totalD) {
  if (!profile || !profile.deviceCount) return { rssSumMiB: null, cpuSumPct: null, readP99Ms: null, actionP99Ms: null }
  const t = totalD / profile.deviceCount
  return {
    rssSumMiB: profile.rssSumMiB == null ? null : profile.rssSumMiB * t,
    cpuSumPct: profile.cpuSumPct == null ? null : profile.cpuSumPct * t,
    readP99Ms: profile.readP99Ms ?? null,
    actionP99Ms: profile.actionP99Ms ?? null,
    ...writePathOf(profile),
    interpolatedBetween: [profile.profileId]
  }
}

// The covering profile's own numbers, unscaled. Below the smallest measured
// point there is nothing to interpolate from, and scaling down in a straight
// line drops the fixed cost of the Kernel, Gateway and idle Workers (a 50-device
// site would read as tens of MiB), so the measured point is quoted as an upper
// bound instead.
function measuredAt (profile) {
  return {
    rssSumMiB: profile.rssSumMiB ?? null,
    cpuSumPct: profile.cpuSumPct ?? null,
    readP99Ms: profile.readP99Ms ?? null,
    actionP99Ms: profile.actionP99Ms ?? null,
    ...writePathOf(profile),
    interpolatedBetween: [profile.profileId]
  }
}

// Below the smallest measured point, draw the line from an empty site with the
// same Worker count (measured, see fitEmptySite) to that point. Latency has no
// zero-device value, so p99 stays at the measured point's.
function fromEmptySite (totalD, profile, emptySite, workers) {
  const empty = emptySiteAt(emptySite, workers)
  if (!empty || totalD >= profile.deviceCount) return null
  const upper = withWorkerBaseline(profile, workers, emptySite)
  return interpolateResources(totalD, {
    profileId: 'empty-site',
    deviceCount: 0,
    rssSumMiB: Math.min(empty.rssSumMiB, upper.rssSumMiB ?? Infinity),
    cpuSumPct: Math.min(empty.cpuSumPct, upper.cpuSumPct ?? Infinity),
    readP99Ms: upper.readP99Ms,
    actionP99Ms: upper.actionP99Ms,
    ...writePathOf(upper)
  }, upper)
}

function interpolateResources (totalD, smaller, larger) {
  if (!larger) return { rssSumMiB: null, cpuSumPct: null, readP99Ms: null, actionP99Ms: null, interpolatedBetween: [] }
  if (!smaller || smaller.profileId === larger.profileId) return measuredAt(larger)
  const span = larger.deviceCount - smaller.deviceCount
  if (span <= 0) return measuredAt(larger)
  const t = (totalD - smaller.deviceCount) / span
  const mix = (a, b) => (a == null || b == null ? b ?? a : a + t * (b - a))
  return {
    rssSumMiB: mix(smaller.rssSumMiB, larger.rssSumMiB),
    cpuSumPct: mix(smaller.cpuSumPct, larger.cpuSumPct),
    readP99Ms: mix(smaller.readP99Ms, larger.readP99Ms),
    actionP99Ms: smaller.actionP99Kind === larger.actionP99Kind
      ? mix(smaller.actionP99Ms, larger.actionP99Ms)
      : larger.actionP99Ms ?? null,
    ...writePathOf(larger),
    interpolatedBetween: [smaller.profileId, larger.profileId]
  }
}

function unmeasured (facts, reason) {
  return {
    status: 'unmeasured',
    reason,
    tier: facts.host?.tier || null,
    deviceCount: facts.deviceCount,
    workerCount: null,
    devicesPerWorker: null,
    kernels: facts.kernels ?? 1,
    gateways: facts.gateways ?? 1,
    matchingProfileId: null,
    rssSumMiB: null,
    cpuSumPct: null,
    readP99Ms: null,
    actionP99Ms: null,
    ...writePathOf(null),
    envelope: { supportedUpTo: null, nearestProfileId: null },
    caveats: [
      reason === 'family-not-in-envelope'
        ? 'No measured profile covers this device family. Run the capacity harness before quoting a size.'
        : 'Not enough measured data to size this site. Run the capacity harness on a matching host.'
    ]
  }
}

function beyondEnvelopeCaveats (facts, supportedUpTo, exceededBrands, showBrandDetail) {
  const pastTotal = !supportedUpTo || facts.deviceCount > supportedUpTo.devices
  const parts = []
  if (pastTotal) {
    parts.push(
      `Requested ${facts.deviceCount} devices is past the densest green profile` +
        (supportedUpTo ? ` (${supportedUpTo.profileId}, ${supportedUpTo.devices} devices)` : '')
    )
  }
  if (exceededBrands.length && (!pastTotal || showBrandDetail)) {
    const detail = exceededBrands
      .map((b) => `${b.type}: ${b.requested} requested, measured green up to ${b.maxGreen}`)
      .join('; ')
    parts.push(
      pastTotal
        ? `Per-family demand also exceeds measured green capacity (${detail})`
        : `Requested per-family demand exceeds measured green capacity (${detail}) even though total ${facts.deviceCount} devices fit within ${supportedUpTo.profileId} (${supportedUpTo.devices} devices)`
    )
  }
  return [`${parts.join('. ')}. Do not claim this layout is supported. Run the harness at this size.`]
}

function beyondEnvelope ({ facts, nearest, supportedUpTo, resources, workers, workerCount, devicesPerWorker, exceededBrands = [], showBrandDetail = false }) {
  return {
    status: 'beyond-envelope',
    reason: 'requested-devices-exceed-green-and-amber',
    tier: facts.host?.tier || nearest?.tier || null,
    deviceCount: facts.deviceCount,
    workerCount,
    devicesPerWorker,
    kernels: facts.kernels ?? 1,
    gateways: facts.gateways ?? 1,
    matchingProfileId: nearest?.profileId || null,
    workers,
    rssSumMiB: resources.rssSumMiB,
    cpuSumPct: resources.cpuSumPct,
    readP99Ms: resources.readP99Ms,
    actionP99Ms: resources.actionP99Ms,
    ...writePathOf(resources),
    envelope: {
      supportedUpTo: supportedUpTo
        ? { devices: supportedUpTo.devices, workers: supportedUpTo.workers, profileId: supportedUpTo.profileId }
        : null,
      nearestProfileId: nearest?.profileId || null
    },
    caveats: beyondEnvelopeCaveats(facts, supportedUpTo, exceededBrands, showBrandDetail)
  }
}

// Below the smallest measured point: memory and CPU come from the empty-site
// line, but p99 is the measured point's. Without an empty-site fit, memory and
// CPU are that point's too. Either way, say which numbers overstate the site.
function upperBoundCaveats (totalD, profile, resources) {
  if (totalD >= profile.deviceCount) return []
  const run = `the smallest run for this mix (${profile.profileId}, ${profile.deviceCount} devices)`
  if (resources.interpolatedBetween[0] === 'empty-site') {
    return [
      `Memory and CPU sit on a line from an empty MDK site to ${run}. Read and action p99 are that run's; ` +
        `a ${totalD}-device site should respond at least as fast.`
    ]
  }
  if (resources.interpolatedBetween.length !== 1) return []
  return [
    `Memory, CPU and p99 are the values measured at ${run}. A ${totalD}-device site uses less; read them as an upper bound.`
  ]
}

function mdkVersionCaveats (profiles) {
  const seen = new Set()
  const caveats = []
  for (const profile of Array.isArray(profiles) ? profiles : [profiles]) {
    const v = (profile?.hardware?.mdkVersion || profile?.mdkVersion || '').split(' ')[0]
    if (!v || !v.startsWith('0.7.') || seen.has(v)) continue
    seen.add(v)
    caveats.push(
      `Measured on MDK ${v}; newer releases (which added persistent telemetry stores) may use more memory per Worker.`
    )
  }
  return caveats
}

function cappedDevicesPerWorker (profile, cap) {
  return Math.min(profile.deviceCount / profile.workerCount, cap)
}

function capCaveats (profile, cap) {
  const measured = profile.deviceCount / profile.workerCount
  if (measured <= cap) return []
  return [
    `${profile.profileId} was ${profile.status} at ${measured} devices per Worker; the recommended ` +
      `operating envelope caps a Worker at ${cap} devices, so the Worker count uses ${cap}.`
  ]
}

function withWorkerBaseline (profile, workerCount, emptySite) {
  if (!profile || !workerCount || workerCount <= profile.workerCount) {
    return profile
  }
  const extraWorkers = workerCount - profile.workerCount
  const extraRss = (emptySite?.rssMiB?.perWorker || 0) * extraWorkers
  const extraCpu = (emptySite?.cpuPct?.perWorker || 0) * extraWorkers
  return {
    ...profile,
    workerCount,
    rssSumMiB: profile.rssSumMiB != null ? profile.rssSumMiB + extraRss : null,
    cpuSumPct: profile.cpuSumPct != null ? profile.cpuSumPct + extraCpu : null
  }
}

function workerScalingCaveats (chosen, workerCount, emptySite) {
  if (!chosen || !workerCount || workerCount <= chosen.workerCount) return []
  if (!emptySite?.rssMiB?.perWorker) {
    return [
      `Memory and CPU estimates reflect ${chosen.workerCount} Worker(s) from ${chosen.profileId}; ` +
        `the recommended deployment runs ${workerCount} Workers.`
    ]
  }
  return []
}

// Highest measured device count for `type` across profiles matching `tier` (or any tier if none exist).
function familyMaxCounts (profiles, type, tier, { includeAmber }) {
  const matching = profiles.filter((p) => p.workers.some((w) => w.type === type))
  let pool = matching.filter((p) => !tier || p.tier === tier || p.tier === 'custom')
  if (!pool.length) pool = matching
  let max = 0
  for (const p of pool) {
    if (p.status === 'red') continue
    if (!includeAmber && p.status !== 'green') continue
    const count = p.workers
      .filter((w) => w.type === type)
      .reduce((s, w) => s + (w.deviceCount || 0), 0)
    if (count > max) max = count
  }
  return max
}

export function sizeSite (facts, envelope) {
  const devices = facts.devices || []
  const hasUnknownCount = devices.some((d) => d.count == null)
  const knownSum = devices.reduce((s, d) => s + (Number(d.count) || 0), 0)
  const totalD = facts.deviceCount ?? (hasUnknownCount ? null : (knownSum || null))
  const types = [...new Set(devices.map((d) => d.type).filter(Boolean))].sort()
  const tier = facts.host?.tier || inferTier(facts.host)
  facts = { ...facts, deviceCount: totalD, host: { ...facts.host, tier } }

  if (!types.length) return unmeasured(facts, 'family-not-in-envelope')
  const knownTypes = new Set(envelope.profiles.flatMap((p) => p.workers.map((w) => w.type)))
  if (types.some((t) => !knownTypes.has(t))) return unmeasured(facts, 'family-not-in-envelope')
  if (!totalD) return unmeasured(facts, 'device-count-unknown')
  // Refuse inconsistent inputs or mixed known+unknown counts that leave 0 devices for an unknown family.
  if (hasUnknownCount
    ? (knownSum > totalD || (knownSum > 0 && knownSum === totalD))
    : (devices.length > 0 && knownSum !== totalD)) {
    return unmeasured(facts, 'device-count-unknown')
  }

  const mixKey = types.join(',')
  const sameMix = envelope.profiles.filter((p) => typeKey(p.workers) === mixKey)
  if (!sameMix.length) return unmeasured(facts, 'family-not-in-envelope')

  let candidates = sameMix.filter((p) => !tier || p.tier === tier || p.tier === 'custom')
  if (!candidates.length) candidates = sameMix

  const cap = envelope.recommendations?.maxDevicesPerWorker ?? Infinity

  // On a tie in device count, the covering profile with fewer Workers: the
  // per-Worker cap then sets the Worker count, rather than copying whichever
  // layout happened to be measured.
  const covering = [...candidates]
    .filter((p) => p.deviceCount >= totalD)
    .sort((a, b) =>
      (STATUS_RANK[a.status] - STATUS_RANK[b.status]) ||
      (a.deviceCount - b.deviceCount) ||
      (a.workerCount - b.workerCount))

  const resolvedCounts = resolveDeviceCounts(devices, totalD)
  const requestedByType = new Map()
  devices.forEach((d, i) => {
    if (!d.type) return
    requestedByType.set(d.type, (requestedByType.get(d.type) || 0) + resolvedCounts[i])
  })
  const brandLimits = [...requestedByType.entries()].map(([type, requested]) => ({
    type,
    requested,
    maxGreen: familyMaxCounts(envelope.profiles, type, tier, { includeAmber: false }),
    maxNonRed: familyMaxCounts(envelope.profiles, type, tier, { includeAmber: true })
  }))
  const withinGreenBrands = brandLimits.every((b) => b.requested <= b.maxGreen)
  const withinAmberBrands = brandLimits.every((b) => b.requested <= b.maxNonRed)
  const exceededBrands = brandLimits.filter((b) => b.requested > b.maxGreen)

  const greenCovering = withinGreenBrands ? covering.filter((p) => p.status === 'green') : []
  const amberCovering = withinAmberBrands ? covering.filter((p) => p.status === 'amber') : []
  const maxGreen = densestGreen(candidates)
  const byDensestBest = (a, b) =>
    (b.deviceCount - a.deviceCount) ||
    (STATUS_RANK[a.status] - STATUS_RANK[b.status]) ||
    (a.workerCount - b.workerCount)
  const maxNonRed = [...candidates].filter((p) => p.status !== 'red').sort(byDensestBest)[0]
  const maxAny = [...candidates].sort(byDensestBest)[0]

  const supported = maxGreen
    ? { devices: maxGreen.deviceCount, workers: maxGreen.workerCount, profileId: maxGreen.profileId }
    : null

  const chosen = greenCovering[0] || amberCovering[0]
  if (chosen) {
    const isGreen = chosen.status === 'green'
    const exact = totalD === chosen.deviceCount
    const smaller = exact
      ? chosen
      : [...candidates]
          .filter((p) => p.status === 'green' && p.deviceCount <= totalD)
          .sort((a, b) => (b.deviceCount - a.deviceCount) || (a.workerCount - b.workerCount))[0] || chosen
    const maxPerWorker = cappedDevicesPerWorker(chosen, cap)
    const workers = planWorkers(devices, maxPerWorker, totalD)
    const workerCount = workers.reduce((s, w) => s + w.workerCount, 0)
    const resources = exact
      ? measuredAt(withWorkerBaseline(chosen, workerCount, envelope.emptySite))
      : (smaller === chosen && fromEmptySite(totalD, chosen, envelope.emptySite, workerCount)) ||
        interpolateResources(
          totalD,
          withWorkerBaseline(smaller, workerCount, envelope.emptySite),
          withWorkerBaseline(chosen, workerCount, envelope.emptySite)
        )
    return {
      status: chosen.status,
      reason: !isGreen
        ? 'within-amber-envelope'
        : exact
          ? 'exact-profile'
          : 'within-green-envelope',
      tier: chosen.tier === 'custom' ? (tier || 'custom') : chosen.tier,
      deviceCount: totalD,
      workerCount,
      devicesPerWorker: Math.ceil(totalD / workerCount),
      kernels: facts.kernels ?? 1,
      gateways: facts.gateways ?? 1,
      matchingProfileId: chosen.profileId,
      workers,
      rssSumMiB: resources.rssSumMiB,
      cpuSumPct: resources.cpuSumPct,
      readP99Ms: resources.readP99Ms,
      actionP99Ms: resources.actionP99Ms,
      ...writePathOf(resources),
      interpolatedBetween: resources.interpolatedBetween,
      envelope: {
        supportedUpTo: supported,
        nearestProfileId: chosen.profileId
      },
      caveats: [
        ...(isGreen ? [] : [`${chosen.profileId} is amber at ${chosen.deviceCount} devices. Treat as little spare capacity, not a supported-up-to bound.`]),
        ...(chosen.source === 'fixture' ? ['Envelope is fixture data, not a measurement.'] : []),
        ...capCaveats(chosen, cap),
        ...upperBoundCaveats(totalD, chosen, resources),
        ...workerScalingCaveats(chosen, workerCount, envelope.emptySite),
        ...mdkVersionCaveats([smaller, chosen])
      ]
    }
  }

  const nearest = maxNonRed || maxAny
  const maxPerWorker = nearest && nearest.workerCount
    ? cappedDevicesPerWorker(nearest, cap)
    : null
  const workers = maxPerWorker ? planWorkers(devices, maxPerWorker, totalD) : []
  const workerCount = workers.length ? workers.reduce((s, w) => s + w.workerCount, 0) : null
  return beyondEnvelope({
    facts,
    nearest,
    supportedUpTo: supported,
    resources: nearest ? scaleFrom(nearest, totalD) : {},
    workers,
    workerCount,
    devicesPerWorker: workerCount ? Math.ceil(totalD / workerCount) : null,
    exceededBrands,
    showBrandDetail: requestedByType.size > 1
  })
}

function resolveDeviceCounts (devices, totalD) {
  const known = devices.reduce((s, d) => s + (d.count ?? 0), 0)
  const unknownIndices = devices.map((d, i) => (d.count == null ? i : -1)).filter((i) => i >= 0)
  if (!unknownIndices.length) return devices.map((d) => d.count || 0)
  const remaining = Math.max(0, (totalD || 0) - known)
  const base = Math.floor(remaining / unknownIndices.length)
  const extraSet = new Set(unknownIndices.slice(0, remaining % unknownIndices.length))
  return devices.map((d, i) => (d.count != null ? d.count : base + (extraSet.has(i) ? 1 : 0)))
}

// Plan Workers per device entry first (each Worker serves one family), then sum
// so workerCount, resource estimates, and the returned layout always agree.
function planWorkers (devices, maxPerWorker, totalD) {
  if (!devices.length || !maxPerWorker || maxPerWorker <= 0) return []
  const counts = resolveDeviceCounts(devices, totalD)
  const grouped = new Map()
  devices.forEach((d, i) => {
    const key = `${d.type}::${d.model ?? ''}`
    const entry = grouped.get(key) || { type: d.type, model: d.model, deviceCount: 0, hasUnknown: false }
    entry.deviceCount += counts[i]
    if (d.count == null) entry.hasUnknown = true
    grouped.set(key, entry)
  })
  return [...grouped.values()].map(({ type, model, deviceCount, hasUnknown }) => ({
    type,
    model,
    deviceCount,
    workerCount: deviceCount > 0 ? Math.ceil(deviceCount / maxPerWorker) : (hasUnknown ? 1 : 0)
  }))
}

export function matchRecommendation (rec, expected, { rssTolerance = 0.2 } = {}) {
  const errors = []
  if (expected.status && rec.status !== expected.status) {
    errors.push(`status: got ${rec.status}, expected ${expected.status}`)
  }
  if (expected.tier && rec.tier !== expected.tier) {
    errors.push(`tier: got ${rec.tier}, expected ${expected.tier}`)
  }
  const kernels = expected.kernels ?? 1
  const gateways = expected.gateways ?? 1
  if (rec.kernels !== kernels) errors.push(`kernels: got ${rec.kernels}, expected ${kernels}`)
  if (rec.gateways !== gateways) errors.push(`gateways: got ${rec.gateways}, expected ${gateways}`)

  if (expected.workerCount != null) {
    const [lo, hi] = Array.isArray(expected.workerCount)
      ? expected.workerCount
      : [expected.workerCount, expected.workerCount]
    if (rec.workerCount == null || rec.workerCount < lo || rec.workerCount > hi) {
      errors.push(`workerCount: got ${rec.workerCount}, expected [${lo}, ${hi}]`)
    }
  }

  if (rec.workers?.length && rec.workerCount != null) {
    const splitWorkers = rec.workers.reduce((s, w) => s + (w.workerCount || 0), 0)
    if (splitWorkers !== rec.workerCount) {
      errors.push(`workerCount: total ${rec.workerCount} disagrees with workers split (${splitWorkers})`)
    }
  }

  if (rec.workers?.length && rec.deviceCount != null) {
    const splitDevices = rec.workers.reduce((s, w) => s + (w.deviceCount || 0), 0)
    if (splitDevices !== rec.deviceCount) {
      errors.push(`deviceCount: total ${rec.deviceCount} disagrees with workers split (${splitDevices})`)
    }
  }

  if (expected.matchingProfileId && rec.matchingProfileId !== expected.matchingProfileId) {
    errors.push(`matchingProfileId: got ${rec.matchingProfileId}, expected ${expected.matchingProfileId}`)
  }

  if (expected.supportedUpToDevices != null) {
    const got = rec.envelope?.supportedUpTo?.devices
    if (got !== expected.supportedUpToDevices) {
      errors.push(`supportedUpTo.devices: got ${got}, expected ${expected.supportedUpToDevices}`)
    }
  }

  if (expected.rssSumMiB != null) {
    const [lo, hi] = Array.isArray(expected.rssSumMiB)
      ? expected.rssSumMiB
      : [expected.rssSumMiB * (1 - rssTolerance), expected.rssSumMiB * (1 + rssTolerance)]
    if (rec.rssSumMiB == null || rec.rssSumMiB < lo || rec.rssSumMiB > hi) {
      errors.push(`rssSumMiB: got ${rec.rssSumMiB}, expected [${lo}, ${hi}]`)
    }
  }

  for (const text of expected.caveatIncludes || []) {
    if (!(rec.caveats || []).some((c) => c.includes(text))) {
      errors.push(`caveats: none includes "${text}"`)
    }
  }

  return { ok: errors.length === 0, errors }
}

const ACTION_P99_LABEL = {
  e2e: 'Action p99 (submit to done)',
  accept: 'Action p99 (accept under flood)'
}

export function renderRecommendation (rec) {
  const rss = rec.rssSumMiB == null ? '_' : `${Math.round(rec.rssSumMiB)} MiB`
  const cpu = rec.cpuSumPct == null ? '_' : `${rec.cpuSumPct.toFixed(1)}% of 1 core (sum)`
  const lines = [
    `# Site sizing recommendation`,
    ``,
    `| Field | Value |`,
    `| --- | --- |`,
    `| Status | **${rec.status}** |`,
    `| Reference tier | ${rec.tier ?? '_'} |`,
    `| Devices | ${rec.deviceCount ?? '_'} |`,
    `| Workers | ${rec.workerCount ?? '_'} |`,
    `| Devices per Worker | ${rec.devicesPerWorker == null ? '_' : rec.devicesPerWorker} |`,
    `| Kernels | ${rec.kernels} |`,
    `| Gateways | ${rec.gateways} |`,
    `| Matching profile | ${rec.matchingProfileId ?? '_'} |`,
    `| Memory, all processes (RSS) | ${rss} |`,
    `| CPU, all processes | ${cpu} |`,
    `| Read p99 | ${rec.readP99Ms == null ? '_' : `${Math.round(rec.readP99Ms)} ms`} |`,
    `| ${ACTION_P99_LABEL[rec.actionP99Kind] || 'Action p99'} | ${rec.actionP99Ms == null ? '_' : `${Math.round(rec.actionP99Ms)} ms`} |`
  ]
  if (rec.actionCapacityPerSec != null) {
    lines.push(`| Kernel action capacity | ${Math.round(rec.actionCapacityPerSec)} actions/s sustained |`)
  }
  if (rec.fleetActionIncompleteRuns > 0) {
    const finished = rec.fleetActionMs == null ? 'no run finished' : `slowest finished run ${(rec.fleetActionMs / 1000).toFixed(1)} s`
    lines.push(`| Fleet-wide action, all devices done | **not reached in ${rec.fleetActionIncompleteRuns} run(s)**; ${finished} |`)
  } else if (rec.fleetActionMs != null) {
    lines.push(`| Fleet-wide action, all devices done | ${(rec.fleetActionMs / 1000).toFixed(1)} s |`)
  }
  if (rec.envelope?.supportedUpTo) {
    const s = rec.envelope.supportedUpTo
    lines.push(``, `Supported up to (densest green): **${s.devices} devices / ${s.workers} Workers** (\`${s.profileId}\`).`)
  }
  if (rec.caveats?.length) {
    lines.push(``, `## Caveats`, ...rec.caveats.map((c) => `- ${c}`))
  }
  lines.push(
    ``,
    `Numbers come from the measured envelope, not from a guess. Hand off to \`mdk-deployment\` to write \`mdk.yaml\`.`
  )
  return lines.join('\n') + '\n'
}
