// Shared parse / summarize / render logic for mdk-validation-suite.
// Zero-dependency and side-effect free: run-checks.mjs does the I/O, this file
// turns command output into results and results into the report.

// The licence allowlist the mdk-publish-security skill applies to production deps.
export const LICENSE_ALLOWLIST = [
  'Apache-2.0', 'MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0', 'Python-2.0', 'Unlicense'
]

// Licences accepted only for packages under these scopes. Font licences belong to fonts:
// OFL-1.1 lets a webfont be bundled and redistributed with any software, but it is not a
// code licence, so a code package under it is still flagged.
export const LICENSE_SCOPED_EXCEPTIONS = [
  { scopes: ['@fontsource/', '@fontsource-variable/'], licenses: ['OFL-1.1'], reason: 'webfont' }
]

export const REGISTRY = 'https://registry.npmjs.org/'

const SEVERITIES = ['critical', 'high', 'moderate', 'low', 'info']

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g

export function stripAnsi (text) {
  return String(text ?? '').replace(ANSI, '')
}

// ---------------------------------------------------------------------------
// Test output

/**
 * Pull pass/fail counts out of one workspace's test log. Understands the three
 * runners in the monorepo:
 * - brittle (backend): `# tests = 274/274 pass`, one per `test:unit` / `test:integration` script
 * - node:test (packages/mdk-skill, root scripts): `ℹ tests 82`, `ℹ pass 82`, `ℹ fail 0`
 * - vitest (packages/cli, ui/ through turbo): `Tests  5 failed | 334 passed (339)`, optionally prefixed `<pkg>:test:`
 * A suite is labelled with the npm script that produced it (unit / integration / test).
 * Lines that look like a runner summary but match none of these land in `unparsed`.
 */
export function parseTestLog (log) {
  const lines = stripAnsi(log).split('\n')
  const suites = []
  const unparsed = []
  let script = 'test'
  let pendingNode = null

  for (const raw of lines) {
    const line = raw.trimEnd()
    const npmScript = line.match(/^> \S+@\S+ (\S+)$/)
    if (npmScript) {
      script = npmScript[1]
      continue
    }

    const brittle = line.match(/^# tests = (\d+)\/(\d+) pass/)
    if (brittle) {
      const passed = Number(brittle[1])
      const total = Number(brittle[2])
      suites.push({ runner: 'brittle', phase: phaseOf(script), passed, total, failed: total - passed })
      continue
    }

    const node = line.match(/^ℹ (tests|pass|fail) (\d+)$/)
    if (node) {
      pendingNode = pendingNode || { runner: 'node:test', phase: phaseOf(script) }
      pendingNode[node[1]] = Number(node[2])
      if (node[1] === 'fail') {
        suites.push({
          runner: 'node:test',
          phase: pendingNode.phase,
          passed: pendingNode.pass ?? 0,
          total: pendingNode.tests ?? (pendingNode.pass ?? 0) + pendingNode.fail,
          failed: pendingNode.fail
        })
        pendingNode = null
      }
      continue
    }

    const vitest = line.match(/^(?:(\S+):\S+:)?\s*Tests\s+(.*?)\s*\((\d+)\)\s*$/)
    if (vitest) {
      const counts = parseVitestCounts(vitest[2])
      if (counts) {
        suites.push({ runner: 'vitest', phase: phaseOf(script), package: vitest[1] || null, passed: counts.passed, total: Number(vitest[3]), failed: counts.failed })
        continue
      }
    }

    // Looks like a runner summary but matched none of the shapes above: keep it,
    // so a changed output format shows up as a warning rather than a smaller total.
    if (/^(?:\S+:\S+:)?\s*(?:Tests\s+\d|# tests\b|ℹ (?:tests|pass|fail)\b)/.test(line)) unparsed.push(line.trim())
  }
  if (pendingNode) unparsed.push(`node:test summary without a \`fail\` line: ${JSON.stringify(pendingNode)}`)

  const totals = suites.reduce(
    (acc, s) => ({ passed: acc.passed + s.passed, total: acc.total + s.total, failed: acc.failed + s.failed }),
    { passed: 0, total: 0, failed: 0 }
  )
  return { suites, totals, unparsed }
}

/** `5 failed | 334 passed | 2 skipped` (any order, any subset) -> { passed, failed }, or null on an unknown token. */
function parseVitestCounts (body) {
  const out = { passed: 0, failed: 0 }
  for (const part of body.split('|').map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+) (passed|failed|skipped|todo|expected fail)$/)
    if (!m) return null
    if (m[2] === 'passed' || m[2] === 'failed') out[m[2]] += Number(m[1])
  }
  return out
}

function phaseOf (script) {
  if (/integration/.test(script)) return 'integration'
  if (/unit/.test(script)) return 'unit'
  return 'test'
}

/**
 * Why a workspace's counts may be incomplete: summary lines the parser could not
 * read, or a clean exit with no suite found. Empty when the counts can be trusted.
 */
export function parseGaps (workspace) {
  const gaps = (workspace.parsed?.unparsed || []).map((l) => `unparsed summary line \`${l.slice(0, 160)}\``)
  if (workspace.exitCode === 0 && !workspace.parsed?.suites?.length) gaps.push('exit 0 but no test summary found in the log')
  return gaps
}

/** Per-phase { passed, total }, or null when the phase did not run. vitest and node:test count as unit. */
export function phaseCounts (parsed, phase) {
  const matching = parsed.suites.filter((s) => (phase === 'unit' ? s.phase !== 'integration' : s.phase === phase))
  if (!matching.length) return null
  return matching.reduce((acc, s) => ({ passed: acc.passed + s.passed, total: acc.total + s.total }), { passed: 0, total: 0 })
}

// ---------------------------------------------------------------------------
// npm audit

/** Summarize `npm audit --json` (npm 7+). */
export function summarizeAudit (json) {
  if (!json || typeof json !== 'object') return { error: 'no audit output' }
  if (json.error) return { error: json.error.summary || json.error.code || 'npm audit failed' }
  const counts = json.metadata?.vulnerabilities || {}
  const findings = Object.entries(json.vulnerabilities || {}).map(([name, v]) => {
    const advisories = (v.via || []).filter((x) => typeof x === 'object')
    return {
      name,
      severity: v.severity,
      isDirect: !!v.isDirect,
      range: v.range,
      fixAvailable: v.fixAvailable === true ? true : v.fixAvailable ? `${v.fixAvailable.name}@${v.fixAvailable.version}` : false,
      advisories: advisories.map((a) => ({ title: a.title, url: a.url, severity: a.severity, range: a.range })),
      via: (v.via || []).filter((x) => typeof x === 'string')
    }
  })
  findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.name.localeCompare(b.name))
  return {
    total: counts.total ?? findings.length,
    counts: Object.fromEntries(SEVERITIES.map((s) => [s, counts[s] ?? 0])),
    dependencies: json.metadata?.dependencies?.total ?? null,
    findings
  }
}

export function auditLabel (summary) {
  if (!summary) return 'not run'
  if (summary.error) return `error: ${summary.error}`
  if (!summary.total) return '0 vulnerabilities'
  return SEVERITIES.filter((s) => summary.counts[s]).map((s) => `${summary.counts[s]} ${s}`).join(', ')
}

// ---------------------------------------------------------------------------
// Lockfiles

function lockEntries (lock) {
  const out = []
  const packages = lock?.packages || {}
  // A `file:` override inside a dependency can leave npm writing the link's target as an
  // empty `{}` entry at a path that exists nowhere. It describes no package: skip it.
  const linkTargets = new Set(Object.values(packages).filter((v) => v?.link).map((v) => v.resolved))
  for (const [key, v] of Object.entries(packages)) {
    if (!key.includes('node_modules/') || v.link) continue
    if (linkTargets.has(key) && Object.keys(v).length === 0) continue
    out.push({ key, name: key.replace(/.*node_modules\//, ''), ...v })
  }
  return out
}

function isProduction (entry) {
  return !entry.dev && !entry.devOptional
}

/**
 * Whether an SPDX licence expression is satisfiable from the allowlist. AND binds
 * tighter than OR and every AND branch is required, so `MIT AND GPL-3.0-only`
 * fails while `MIT OR GPL-3.0-only` passes. `X WITH exception` is judged on X,
 * `X+` on X. Anything that does not parse is not allowed.
 */
export function licenseAllowed (expression, allowed = new Set(LICENSE_ALLOWLIST)) {
  const tokens = String(expression ?? '').match(/\(|\)|[^\s()]+/g) || []
  let i = 0
  let malformed = false
  const isOp = (t, op) => typeof t === 'string' && t.toUpperCase() === op
  function primary () {
    const t = tokens[i++]
    if (t === '(') {
      const v = orExpr()
      if (tokens[i] === ')') i++
      else malformed = true
      return v
    }
    if (t == null || t === ')' || isOp(t, 'AND') || isOp(t, 'OR') || isOp(t, 'WITH')) {
      malformed = true
      return false
    }
    if (isOp(tokens[i], 'WITH')) i += 2
    return allowed.has(t.replace(/\+$/, ''))
  }
  function andExpr () {
    let v = primary()
    while (isOp(tokens[i], 'AND')) {
      i++
      const right = primary()
      v = v && right
    }
    return v
  }
  function orExpr () {
    let v = andExpr()
    while (isOp(tokens[i], 'OR')) {
      i++
      const right = andExpr()
      v = v || right
    }
    return v
  }
  const result = orExpr()
  return !malformed && i === tokens.length && result
}

/**
 * Production-dependency licences against the allowlist. A licence outside it is accepted,
 * and listed under `exceptions`, when the package's scope has a matching scoped exception.
 */
export function licenseTally (lock, allow = LICENSE_ALLOWLIST, scoped = LICENSE_SCOPED_EXCEPTIONS) {
  const allowed = new Set(allow)
  const counts = {}
  const outside = []
  const exceptions = []
  let packages = 0
  for (const e of lockEntries(lock)) {
    if (!isProduction(e)) continue
    packages++
    const license = typeof e.license === 'string' ? e.license : 'UNKNOWN'
    counts[license] = (counts[license] || 0) + 1
    if (licenseAllowed(license, allowed)) continue
    const label = `${e.name}${e.version ? `@${e.version}` : ''} (${license})`
    const rule = scoped.find((x) => x.scopes.some((p) => String(e.name).startsWith(p)) &&
      licenseAllowed(license, new Set([...allowed, ...x.licenses])))
    if (rule) exceptions.push(`${label}, ${rule.reason}`)
    else outside.push(label)
  }
  return { packages, counts, outside: [...new Set(outside)].sort(), exceptions: [...new Set(exceptions)].sort() }
}

/** Lockfile entries resolved from somewhere other than the npm registry (git, tarball URLs, other registries). */
export function nonRegistryResolved (lock) {
  return lockEntries(lock)
    .filter((e) => e.resolved && !e.resolved.startsWith(REGISTRY))
    .map((e) => ({ name: e.name, version: e.version, resolved: e.resolved, production: isProduction(e) }))
}

/** Production packages that declare an install script (preinstall / install / postinstall). */
export function installScripts (lock) {
  return [...new Set(lockEntries(lock).filter((e) => isProduction(e) && e.hasInstallScript).map((e) => `${e.name}@${e.version}`))].sort()
}

/**
 * Semver precedence: core numerically, then a prerelease sorts below its
 * release (1.0.0-beta.1 < 1.0.0), then prerelease identifiers left to right
 * (numeric below alphanumeric, fewer identifiers below more). Build metadata is ignored.
 */
export function compareVersions (a, b) {
  const split = (v) => {
    const s = String(v ?? '').split('+')[0]
    const dash = s.indexOf('-')
    const core = (dash === -1 ? s : s.slice(0, dash)).split('.').map((x) => Number(x) || 0)
    const pre = dash === -1 ? [] : s.slice(dash + 1).split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : x))
    return { core, pre }
  }
  const pa = split(a)
  const pb = split(b)
  for (let i = 0; i < Math.max(pa.core.length, pb.core.length, 3); i++) {
    const d = (pa.core[i] ?? 0) - (pb.core[i] ?? 0)
    if (d) return d
  }
  if (!pa.pre.length || !pb.pre.length) return pb.pre.length - pa.pre.length
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const x = pa.pre[i]
    const y = pb.pre[i]
    if (x === y) continue
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (typeof x === 'number' && typeof y === 'number') return x - y
    if (typeof x === 'number') return -1
    if (typeof y === 'number') return 1
    return x < y ? -1 : 1
  }
  return 0
}

/**
 * Third-party packages added, removed or changed between two lockfiles. A
 * package installed at several versions compares by its version set. A change
 * whose highest version went down is listed under `downgrades` as well.
 */
export function lockDiff (oldLock, newLock) {
  const index = (lock) => {
    const m = new Map()
    for (const e of lockEntries(lock)) {
      if (!m.has(e.name)) m.set(e.name, { versions: new Set(), production: false })
      const slot = m.get(e.name)
      slot.versions.add(e.version)
      slot.production ||= isProduction(e)
    }
    return m
  }
  const a = index(oldLock)
  const b = index(newLock)
  const added = []
  const removed = []
  const changed = []
  const downgrades = []
  for (const [name, now] of b) {
    const before = a.get(name)
    if (!before) {
      added.push({ name, versions: [...now.versions].sort(compareVersions), production: now.production })
      continue
    }
    const from = [...before.versions].sort(compareVersions)
    const to = [...now.versions].sort(compareVersions)
    if (from.join() === to.join()) continue
    const entry = { name, from, to, production: now.production }
    changed.push(entry)
    if (compareVersions(to[to.length - 1], from[from.length - 1]) < 0) downgrades.push(entry)
  }
  for (const [name, before] of a) {
    if (!b.has(name)) removed.push({ name, versions: [...before.versions].sort(compareVersions), production: before.production })
  }
  const byName = (x, y) => x.name.localeCompare(y.name)
  return { added: added.sort(byName), removed: removed.sort(byName), changed: changed.sort(byName), downgrades: downgrades.sort(byName) }
}

// ---------------------------------------------------------------------------
// GitHub Actions pins

/**
 * `uses:` references not pinned to a 40-character commit SHA. Local actions
 * (`./...`) and docker images are skipped. `files` maps path -> file text.
 */
export function unpinnedActions (files) {
  const out = []
  for (const [file, text] of Object.entries(files)) {
    String(text).split('\n').forEach((line, i) => {
      const m = line.match(/^\s*-?\s*uses:\s*['"]?([^'"\s#]+)/)
      if (!m) return
      const ref = m[1]
      if (ref.startsWith('./') || ref.startsWith('docker://')) return
      if (/@[0-9a-f]{40}$/.test(ref)) return
      out.push({ file, line: i + 1, uses: ref })
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Benchmark

function procSums (resourceSummary) {
  let rss = 0
  let cpu = 0
  for (const [name, p] of Object.entries(resourceSummary || {})) {
    if (name === 'mocks') continue
    rss += p?.avgRssMiB || 0
    cpu += p?.avgCpuPct || 0
  }
  return { rssSumMiB: rss || null, cpuSumPct: cpu || null }
}

function busiestCpu (resourceSummary) {
  const values = Object.entries(resourceSummary || {}).filter(([n]) => n !== 'mocks').map(([, p]) => p?.avgCpuPct).filter(Number.isFinite)
  return values.length ? Math.max(...values) : null
}

// Routine commands that did not end in SUCCESS plus fleet-wide devices that did not execute.
function writePathNotExecuted (r) {
  const routine = r.routineActions ? r.routineActions.attempted - (r.routineActions.outcomes?.SUCCESS || 0) : 0
  const fleet = (Array.isArray(r.fleetActions) ? r.fleetActions : []).reduce((n, f) => n + (f.failed || 0), 0)
  return routine + fleet
}

/** The figures the report quotes from one harness result JSON (`results/<id>.json`). */
export function summarizeBenchmark (r) {
  const fleetRuns = Array.isArray(r.fleetActions) ? r.fleetActions : []
  const fleetTimes = fleetRuns.map((f) => f.allExecutedMs).filter(Number.isFinite)
  const sums = procSums(r.resourceSummary)
  return {
    profileId: r.profileId,
    deviceCount: r.deviceCount,
    workerCount: r.workerCount,
    family: [...new Set((r.workersBreakdown || []).map((w) => `${w.type}${w.model ? ` (${w.model})` : ''}`))].join(', '),
    startUtc: r.timestamps?.startUtc ?? null,
    endUtc: r.timestamps?.endUtc ?? null,
    verdict: r.verdict || {},
    thresholds: r.thresholds || {},
    headroomRatio: r.headroomRatio ?? null,
    readsPerSec: r.throughput?.readsPerSec ?? null,
    // Everything the harness's rejects + timeouts verdict counts: reads, the older harness's
    // action flood (actionLoad), and the write path's commands that did not execute.
    rejected: (r.throughput?.rejected ?? 0) + (r.actionLoad?.rejected ?? 0),
    timedOut: (r.throughput?.timedOut ?? 0) + (r.actionLoad?.timedOut ?? 0),
    notExecuted: writePathNotExecuted(r),
    completed: r.throughput?.completed ?? null,
    readP99Ms: r.latencies?.telemetrySingle?.p99Ms ?? null,
    gatewayReadP99Ms: r.latencies?.gatewayTelemetrySingle?.p99Ms ?? null,
    actionE2eP99Ms: r.latencies?.actionE2e?.p99Ms ?? null,
    actionExecP99Ms: r.latencies?.actionExec?.p99Ms ?? null,
    routine: r.routineActions
      ? { ratePerSec: r.routineActions.ratePerSec, attempted: r.routineActions.attempted, outcomes: r.routineActions.outcomes || {} }
      : null,
    fleet: fleetRuns.length
      ? {
          runs: fleetRuns.length,
          // The slowest run that finished. A run where some device never executed has
          // no time; it is counted in incompleteRuns, never dropped.
          slowestMs: fleetTimes.length ? Math.max(...fleetTimes) : null,
          incompleteRuns: fleetRuns.length - fleetTimes.length,
          commands: fleetRuns.reduce((n, f) => n + (f.devices || 0), 0),
          succeeded: fleetRuns.reduce((n, f) => n + (f.succeeded || 0), 0),
          // The harness's `failed` is devices - succeeded, so it already includes the unsettled ones.
          failed: fleetRuns.reduce((n, f) => n + (f.failed || 0), 0)
        }
      : null,
    capacityPerSec: r.actionCapacity?.capacityPerSec ?? null,
    ceilingPerSec: r.actionCapacity?.ceilingPerSec ?? null,
    legacyActionSubmitP99Ms: r.actionCapacity ? null : r.latencies?.actionSubmit?.p99Ms ?? null,
    busiestCpuPct: busiestCpu(r.resourceSummary),
    rssSlopeMiBPerHour: r.rssSlopeMiBPerHour ?? null,
    workerRestartMs: r.failureBehaviour?.workerRestart?.servingMs ?? r.failureBehaviour?.workerRestart?.ms ?? null,
    kernelRestartMs: r.failureBehaviour?.kernelRestart?.servingMs ?? r.failureBehaviour?.kernelRestart?.ms ?? null,
    ...sums
  }
}

// ---------------------------------------------------------------------------
// Roll-up

/**
 * clean / findings / error for a scanner run. run-checks.mjs runs gitleaks with
 * `--exit-code 3`, so 3 means leaks were found and any other non-zero exit is the
 * tool failing (no verdict). Older results without `outcome` cannot tell the two
 * apart, so their non-zero exits count as errors.
 */
export function toolOutcome (tool) {
  if (tool?.outcome) return tool.outcome
  return tool?.exitCode === 0 ? 'clean' : 'error'
}

/** Point each security suite at its workspace's latest test result (superseded runs ignored). */
export function suiteResults (suites, workspaces) {
  const byWorkspace = new Map()
  for (const w of workspaces || []) {
    if (w.superseded) continue
    byWorkspace.set(w.group === 'ui' ? 'ui' : w.name, w.exitCode)
  }
  return (suites || []).map((s) => ({ ...s, workspaceExitCode: byWorkspace.has(s.workspace) ? byWorkspace.get(s.workspace) : null }))
}

/**
 * Merge a partial test rerun (`--only` / `--skip`) into the saved results: each
 * rerun workspace replaces its earlier entries in place, everything else is
 * kept, new workspaces go at the end. ui entries (build, run, re-run) share one key.
 */
export function mergeTestWorkspaces (previous, fresh) {
  const keyOf = (w) => (w.group === 'ui' ? 'ui' : w.name)
  const freshByKey = new Map()
  for (const w of fresh) {
    if (!freshByKey.has(keyOf(w))) freshByKey.set(keyOf(w), [])
    freshByKey.get(keyOf(w)).push(w)
  }
  const out = []
  const placed = new Set()
  for (const w of previous || []) {
    const key = keyOf(w)
    if (!freshByKey.has(key)) out.push(w)
    else if (!placed.has(key)) {
      out.push(...freshByKey.get(key))
      placed.add(key)
    }
  }
  for (const [key, ws] of freshByKey) if (!placed.has(key)) out.push(...ws)
  return out
}

const STATUS_ORDER = ['fail', 'warn', 'pass', 'not run']

export function worstStatus (statuses) {
  const present = statuses.filter(Boolean)
  if (!present.length) return 'not run'
  for (const s of STATUS_ORDER) if (present.includes(s)) return s
  return 'not run'
}

/** pass / warn / fail for each section from the raw results. */
export function sectionStatuses (results, blueprint = null) {
  const s = {}

  const audits = results.deps?.audits || []
  if (audits.length) {
    const prodBad = audits.some((a) => a.production && (a.summary?.counts?.high || a.summary?.counts?.critical || a.summary?.counts?.moderate))
    const highAny = audits.some((a) => a.summary?.counts?.high || a.summary?.counts?.critical)
    const anyFinding = audits.some((a) => a.summary?.total)
    const errored = audits.some((a) => a.summary?.error)
    s.vulnerabilities = prodBad || highAny ? 'fail' : anyFinding || errored ? 'warn' : 'pass'
  }

  if (results.review) {
    const r = results.review
    const scriptsFailed = (r.scripts || []).some((x) => x.exitCode !== 0)
    const observations = (r.licenses || []).some((l) => l.outside.length) ||
      (r.unpinnedActions || []).length ||
      (r.lockDiffs || []).some((d) => d.diff?.downgrades?.some((x) => x.production) || d.diff?.added?.some((a) => a.production)) ||
      (r.installScripts || []).some((x) => x.packages.length)
    s.dependencyReview = scriptsFailed ? 'fail' : observations ? 'warn' : 'pass'
  }

  if (results.tests?.workspaces?.length) {
    const failed = results.tests.workspaces.some((w) => w.exitCode !== 0 && !w.superseded)
    const recovered = results.tests.workspaces.some((w) => w.superseded)
    const gaps = results.tests.workspaces.some((w) => !w.superseded && parseGaps(w).length)
    s.tests = failed ? 'fail' : recovered || gaps ? 'warn' : 'pass'
  }

  if (results.security) {
    const missing = (results.security.suites || []).some((x) => !x.exists || x.workspaceExitCode == null)
    const red = (results.security.suites || []).some((x) => x.workspaceExitCode != null && x.workspaceExitCode !== 0)
    const secrets = (results.security.trackedSecrets || []).length
    const tools = (results.security.tools || []).map(toolOutcome)
    const leaks = tools.includes('findings')
    const toolError = tools.includes('error')
    s.securityTests = red || secrets || leaks ? 'fail' : missing || toolError ? 'warn' : 'pass'
  }

  if (blueprint?.controls?.length) {
    s.blueprint = blueprint.controls.some((c) => c.status === 'DRIFT') ? 'warn' : 'pass'
  }

  if (results.bench?.runs?.length) {
    const overall = results.bench.runs.map((r) => r.summary?.verdict?.overall || 'error')
    s.benchmark = overall.includes('red') || overall.includes('error') ? 'fail' : overall.includes('amber') ? 'warn' : 'pass'
  }
  return s
}

// ---------------------------------------------------------------------------
// Report rendering

const STATUS_WORD = { pass: 'PASS', warn: 'PASS with observations', fail: 'FAIL', 'not run': 'NOT RUN' }

function fmt (n, digits = 1) {
  if (n == null || !Number.isFinite(n)) return '—'
  return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(digits)
}

function counts (c) {
  return c ? `${fmt(c.passed)}/${fmt(c.total)}` : '—'
}

function codeBlock (lines, lang = 'bash') {
  return ['```' + lang, ...lines, '```']
}

function sectionHeader (n, title) {
  return ['', '---', '', `## ${n}. ${title}`, '']
}

function notRun (what) {
  return [`Not run in this pass (${what}).`]
}

function renderEnv (env, phaseRuns) {
  if (!env) return []
  const git = env.git || {}
  const host = env.host || {}
  return [
    '## Scope and environment',
    '',
    `- Repository: branch \`${git.branch ?? '?'}\`, commit \`${git.commit ?? '?'}\`${git.subject ? ` ("${git.subject}")` : ''}, ` +
      `${git.dirtyAtStart?.length ? `${git.dirtyAtStart.length} changed path(s) at start` : 'clean tree at start'}`,
    `- Host: ${host.cpuModel ?? '?'} (${host.cpuCoresLogical ?? '?'} logical cores), ${fmt(host.ramGiB, 0)} GiB RAM, ${host.os ?? '?'}` +
      (host.disk ? `, disk ${host.disk}` : ''),
    `- Toolchain: Node.js ${env.node ?? '?'}, npm ${env.npm ?? '?'}`,
    ...(env.runningStack != null ? [`- Running MDK stack: ${env.runningStack}`] : []),
    ...phaseCommitLines(phaseRuns, git.commit),
    ''
  ]
}

// Listed only when phases ran on different commits (a resume with --allow-mixed-commits).
function phaseCommitLines (phaseRuns, envCommit) {
  const runs = Object.entries(phaseRuns || {})
  const commits = new Set([envCommit, ...runs.map(([, r]) => r.commit)].filter(Boolean))
  if (commits.size < 2) return []
  return [
    '- **Phases ran on different commits.** Read each section against its own commit:',
    ...runs.map(([phase, r]) => `  - ${phase}: \`${r.commit}\`${r.subject ? ` ("${r.subject}")` : ''}, ${r.dirty ? `${r.dirty} changed path(s)` : 'clean tree'}, ${r.startedAt}`)
  ]
}

function renderVulnerabilities (deps) {
  if (!deps?.audits?.length) return notRun('`--phases deps`')
  const lines = ['### How it was run', '', ...codeBlock(deps.audits.map((a) => `${a.command}${a.cwd !== '.' ? `   # in ${a.cwd}` : ''}`))]
  if (deps.signatures?.length) lines.push(...codeBlock(deps.signatures.map((s) => `${s.command}${s.cwd !== '.' ? `   # in ${s.cwd}` : ''}`)))
  lines.push('', '### Results', '', '| Lockfile | Scope | Packages | Result |', '| --- | --- | --- | --- |')
  for (const a of deps.audits) {
    lines.push(`| \`${a.cwd}\` | ${a.production ? 'production only' : 'all deps'} | ${fmt(a.summary?.dependencies)} | ${auditLabel(a.summary)} |`)
  }
  const findings = new Map()
  for (const a of deps.audits) {
    for (const f of a.summary?.findings || []) {
      const key = `${a.cwd}:${f.name}`
      const prev = findings.get(key)
      findings.set(key, { cwd: a.cwd, ...f, production: (prev?.production || false) || a.production })
    }
  }
  if (findings.size) {
    lines.push('')
    for (const f of findings.values()) {
      const adv = f.advisories.map((x) => (x.url ? `[${x.title || x.url}](${x.url})` : x.title)).join('; ') || (f.via.length ? `via ${f.via.join(', ')}` : '')
      lines.push(
        `- **${f.cwd}: \`${f.name}\`, ${f.severity}**${f.production ? ' (in the production tree)' : ' (dev/build only)'}. ` +
          `${adv}${f.range ? `. Range \`${f.range}\`` : ''}. Fix: ${f.fixAvailable === true ? 'available' : f.fixAvailable || 'none listed'}`
      )
    }
  }
  for (const s of deps.signatures || []) {
    lines.push(`- \`${s.command}\` in \`${s.cwd}\`: ${s.exitCode === 0 ? 'OK' : `exit ${s.exitCode}`}${s.note ? `. ${s.note}` : ''}`)
  }
  for (const c of deps.auditCi || []) {
    lines.push(`- audit-ci (CI's high/critical gate) in \`${c.cwd}\`: ${c.exitCode === 0 ? 'PASS' : `FAIL (exit ${c.exitCode})`}`)
  }
  return lines
}

function renderReview (review) {
  if (!review) return notRun('`--phases review`')
  const lines = [
    'CI runs `actions/dependency-review-action` on each pull request. It needs a GitHub PR, so the same checks are reproduced',
    'locally: the advisory scan (section 1), a lockfile diff against the last release tag, a licence check, supply-chain pins and',
    'the repo\'s own dependency-hygiene scripts.',
    '',
    '### How it was run',
    '',
    ...codeBlock([
      ...(review.scripts || []).map((s) => s.command),
      ...(review.baseline ? [`git show ${review.baseline}:<lockfile>   # diffed against the working tree (added / removed / changed / downgraded)`] : []),
      '# licences of production deps from each lockfile, against the publish-security allowlist:',
      `#   ${LICENSE_ALLOWLIST.join(';')}`,
      ...LICENSE_SCOPED_EXCEPTIONS.map((x) => `#   plus ${x.licenses.join(';')} for ${x.scopes.map((p) => `${p}*`).join(', ')} only (${x.reason})`),
      '# lockfile entries resolved outside registry.npmjs.org; production packages with install scripts',
      '# .github/workflows and .github/actions: `uses:` not pinned to a 40-char SHA'
    ]),
    '',
    '### Results',
    ''
  ]
  for (const s of review.scripts || []) lines.push(`- \`${s.command}\`: **${s.exitCode === 0 ? 'OK' : `FAILED (exit ${s.exitCode})`}**`)
  for (const d of review.lockDiffs || []) {
    if (d.error) {
      lines.push(`- Changes since \`${review.baseline}\` (\`${d.lockfile}\`): not compared (${d.error})`)
      continue
    }
    const { added, removed, changed, downgrades } = d.diff
    const prodAdded = added.filter((a) => a.production)
    lines.push(`- **Changes since \`${review.baseline}\` (\`${d.lockfile}\`)**: ${added.length} added, ${removed.length} removed, ${changed.length} version changes`)
    if (added.length) {
      lines.push(`  - Added: ${added.map((a) => `\`${a.name}@${a.versions.join(',')}\`${a.production ? '' : ' (dev)'}`).join(', ')}. ` +
        (prodAdded.length ? `**${prodAdded.length} new runtime dependenc${prodAdded.length === 1 ? 'y' : 'ies'}**` : '**No new runtime dependency**'))
    }
    if (removed.length) lines.push(`  - Removed: ${removed.slice(0, 25).map((r) => `\`${r.name}\``).join(', ')}${removed.length > 25 ? `, and ${removed.length - 25} more` : ''}`)
    const prodDown = downgrades.filter((x) => x.production)
    const devDown = downgrades.length - prodDown.length
    if (prodDown.length) {
      lines.push(`  - Runtime packages moved *down* a version (${prodDown.length}): ${prodDown.slice(0, 20).map((x) => `\`${x.name}\` ${x.from.join(',')} → ${x.to.join(',')}`).join(', ')}` +
        `${prodDown.length > 20 ? `, and ${prodDown.length - 20} more` : ''}. Check none of them rolls back a published fix`)
    }
    if (devDown) lines.push(`  - Dev-only packages moved down a version: ${devDown} (full list in \`results.json\`)`)
  }
  if ((review.licenses || []).length) {
    lines.push('- **Licences (production deps)**')
    for (const l of review.licenses) {
      const top = Object.entries(l.counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')
      lines.push(`  - \`${l.lockfile}\`: ${l.packages} packages: ${top}`)
      if (l.outside.length) lines.push(`    - Outside the allowlist, check by hand: ${l.outside.map((x) => `\`${x}\``).join(', ')}`)
      if (l.exceptions?.length) lines.push(`    - Accepted by a scoped exception: ${l.exceptions.map((x) => `\`${x}\``).join(', ')}`)
    }
  }
  lines.push('- **Supply chain**')
  for (const n of review.nonRegistry || []) {
    const prod = n.entries.filter((e) => e.production)
    lines.push(`  - \`${n.lockfile}\`: ${n.entries.length} entries resolved outside the npm registry (${prod.length} production)` +
      (n.entries.length ? `: ${n.entries.slice(0, 10).map((e) => `\`${e.name}\` ${pinNote(e.resolved)}`).join(', ')}${n.entries.length > 10 ? ', ...' : ''}` : ''))
  }
  for (const i of review.installScripts || []) {
    lines.push(`  - \`${i.lockfile}\`: ${i.packages.length ? `production packages with install scripts: ${i.packages.map((p) => `\`${p}\``).join(', ')}` : 'no production package declares an install script'}`)
  }
  const unpinned = review.unpinnedActions || []
  lines.push(`  - GitHub Actions: ${unpinned.length ? `${unpinned.length} \`uses:\` not pinned to a SHA: ${unpinned.map((u) => `\`${u.file}:${u.line}\` (\`${u.uses}\`)`).join(', ')}` : 'every `uses:` is pinned to a commit SHA'}`)
  if (review.missingTools?.length) lines.push(`- Tools not installed on this host, so not run: ${review.missingTools.map((t) => `\`${t}\``).join(', ')}`)
  return lines
}

function pinNote (resolved) {
  const m = String(resolved).match(/#([0-9a-f]{7,40})$/)
  if (m) return m[1].length === 40 ? '(pinned to a commit SHA)' : `(**short ref \`${m[1]}\`**)`
  if (/^git/.test(resolved)) return '(**git, no commit pin**)'
  return `(\`${resolved}\`)`
}

function renderTests (tests) {
  if (!tests?.workspaces?.length) return notRun('`--phases tests`')
  const backend = tests.workspaces.filter((w) => w.group !== 'ui')
  const ui = tests.workspaces.filter((w) => w.group === 'ui')
  const lines = [
    '### How it was run',
    '',
    'One workspace at a time (parallel runs contend for DHT ports), each with its own `test` script, which runs `lint` first in',
    'every backend package:',
    '',
    ...codeBlock(tests.commands || []),
    '',
    '### 3.1 Backend, packages, examples and root scripts',
    '',
    '| Workspace | Unit | Integration | Exit | Time |',
    '| --- | --- | --- | --- | --- |'
  ]
  let subtotal = 0
  let subfail = 0
  for (const w of backend) {
    lines.push(`| ${w.name} | ${counts(w.unit)} | ${counts(w.integration)} | ${w.exitCode} | ${fmt(w.seconds, 0)} s |`)
    subtotal += w.parsed?.totals?.total || 0
    subfail += w.parsed?.totals?.failed || 0
  }
  lines.push('', `Subtotal: ${fmt(subtotal)} tests, ${fmt(subfail)} failures.`)
  if (backend.some((w) => w.exitCode !== 0 && !(w.parsed?.totals?.failed))) {
    lines.push('', 'A non-zero exit with no failed test usually means lint or a crash before the runner printed totals: read the log.')
  }
  if (ui.length) {
    lines.push('', '### 3.2 UI workspace', '')
    for (const w of ui) {
      lines.push(`- \`${w.command}\`: exit ${w.exitCode}${w.superseded ? ' (superseded by the re-run below)' : ''}${w.note ? `. ${w.note}` : ''}`)
    }
    const final = ui.filter((w) => !w.superseded).at(-1)
    const pkgs = (final?.parsed?.suites || []).filter((s) => s.package)
    if (pkgs.length) {
      lines.push('', '| UI package | Tests |', '| --- | --- |')
      for (const s of pkgs) lines.push(`| ${s.package} | ${s.passed}/${s.total}${s.failed ? ` (**${s.failed} failed**)` : ''} |`)
      const t = final.parsed.totals
      lines.push('', `Subtotal: ${fmt(t.total)} tests, ${fmt(t.failed)} failures.`)
    }
  }
  const counted = tests.workspaces.filter((w) => !w.superseded)
  const all = counted.reduce((a, w) => ({ total: a.total + (w.parsed?.totals?.total || 0), failed: a.failed + (w.parsed?.totals?.failed || 0) }), { total: 0, failed: 0 })
  lines.push('', `**Grand total: ${fmt(all.total)} tests, ${fmt(all.failed)} failures.** Logs: \`${tests.logDir ?? 'logs/tests'}\`.`)
  const gapped = counted.map((w) => ({ w, gaps: parseGaps(w) })).filter((x) => x.gaps.length)
  if (gapped.length) {
    lines.push('', '**The totals above may be short.** These workspaces printed output the parser could not count; read their logs:', '')
    for (const { w, gaps } of gapped) lines.push(`- ${w.name} (\`${w.log}\`): ${gaps.join('; ')}`)
  }
  return lines
}

function renderSecurity (security, blueprint) {
  const lines = ['### 4.1 Automated security suites', '']
  if (!security) {
    lines.push(...notRun('`--phases security`'))
  } else {
    lines.push('These suites exercise the blueprint\'s controls directly. They run as part of section 3; this lists each file and whether', 'its workspace passed.', '')
    lines.push('| Suite | Covers | Present | Workspace result |', '| --- | --- | --- | --- |')
    for (const s of security.suites || []) {
      const ws = s.workspaceExitCode == null ? 'not run' : s.workspaceExitCode === 0 ? 'passed' : `**exit ${s.workspaceExitCode}**`
      lines.push(`| \`${s.path}\` | ${s.covers} | ${s.exists ? 'yes' : '**missing**'} | ${ws} |`)
    }
    const secrets = security.trackedSecrets || []
    lines.push('', `- Tracked files that look like keys or env files: ${secrets.length ? secrets.map((x) => `**\`${x}\`**`).join(', ') : 'none'}` +
      `${security.allowedSecrets?.length ? ` (allowed: ${security.allowedSecrets.map((x) => `\`${x}\``).join(', ')})` : ''}`)
    for (const t of security.tools || []) {
      const outcome = toolOutcome(t)
      const text = outcome === 'clean'
        ? 'clean'
        : outcome === 'findings'
          ? `**${t.findings ?? 'some'} finding(s)**, see \`${t.log}\``
          : `**tool error** (exit ${t.exitCode}), no verdict; see \`${t.log}\``
      lines.push(`- \`${t.command}\`: ${text}`)
    }
    if (security.refreshedFromTests) {
      lines.push(`- Workspace results refreshed from the latest tests run (${security.refreshedFromTests}); the file and secret checks ran earlier`)
    }
  }

  lines.push('', '### 4.2 Site security blueprint conformance (`docs/guides/security/index.md`)', '')
  if (!blueprint?.controls?.length) {
    lines.push('Not reviewed in this pass. The review is a manual code trace; see the skill\'s `references/blueprint-review.md`.')
    return lines
  }
  const match = blueprint.controls.filter((c) => c.status !== 'DRIFT').length
  const drift = blueprint.controls.length - match
  lines.push('#### How it was run', '', blueprint.method ||
    'A read-only code review of every code-verifiable claim in the blueprint. Each claim was traced to its implementation and to the test that covers it.',
  '', `#### Results: ${match} MATCH, ${drift} DRIFT`, '', '| # | Control | Status | Evidence |', '| --- | --- | --- | --- |')
  blueprint.controls.forEach((c, i) => {
    const status = c.status === 'DRIFT' ? '**DRIFT**' : c.status
    lines.push(`| ${i + 1} | ${c.status === 'DRIFT' ? `**${c.control}**` : c.control} | ${status} | ${c.evidence || ''} |`)
  })
  for (const d of blueprint.drifts || []) {
    lines.push('', `#### DRIFT: ${d.title}`, '', ...(d.details || []).map((x) => `- ${x}`))
  }
  if (blueprint.edgeCases?.length) lines.push('', '#### Wording and edge cases (not drift)', '', ...blueprint.edgeCases.map((x) => `- ${x}`))
  if (blueprint.deviations?.length) lines.push('', '#### Deliberate deviations in the local setups', '', ...blueprint.deviations.map((x) => `- ${x}`))
  return lines
}

// A write-path cell; runs from the older harness have no value, so they show a bare dash.
// A run where not every device executed has no time, so it must not read as the
// slowest finished run: say how many runs never reached every device.
function fleetCell (fleet, verdict) {
  if (!fleet) return '—'
  if (fleet.incompleteRuns > 0) {
    const finished = fleet.slowestMs == null ? 'no run finished' : `slowest finished run ${fmt(fleet.slowestMs)} ms`
    return `**not reached in ${fleet.incompleteRuns} of ${fleet.runs} run(s)**; ${finished} ${verdictCell(verdict)}`
  }
  return measured(fleet.slowestMs, ' ms', verdict)
}

function measured (value, unit, verdict) {
  return value == null ? '—' : `${fmt(value)}${unit} ${verdictCell(verdict)}`
}

function verdictCell (v) {
  if (!v) return '—'
  return v === 'red' ? '**red**' : v
}

function renderBenchmark (bench) {
  if (!bench?.runs?.length) return notRun('`--phases bench`')
  const runs = bench.runs
  const head = (label) => `| ${label} | ${runs.map((r) => `${r.summary?.workerCount ?? r.workers} Worker${(r.summary?.workerCount ?? r.workers) === 1 ? '' : 's'}`).join(' | ')} |`
  const sep = `| --- | ${runs.map(() => '---').join(' | ')} |`
  const row = (label, f) => `| ${label} | ${runs.map((r) => (r.summary ? f(r.summary) : 'error')).join(' | ')} |`
  const t = runs.find((r) => r.summary)?.summary?.thresholds || {}
  const lines = [
    '### How it was run',
    '',
    'The capacity harness (`backend/tests/benchmark`) boots mocks, the Kernel, the Gateway and each Worker as separate OS',
    'processes, with real TCP/HRPC round trips over loopback.',
    '',
    ...codeBlock(['cd backend/tests/benchmark', ...runs.map((r) => r.command)]),
    '',
    ...runs.map((r) => `- \`${r.id}\`: ${fmt(r.seconds, 0)} s, exit ${r.exitCode}${r.exitCode === 1 && r.summary?.verdict?.overall === 'red' ? ' (the harness exits 1 when the verdict is red)' : ''}` +
      `${r.error ? `, **${r.error}**` : ''}. Report: \`backend/tests/benchmark/results/${r.id}.md\``),
    '',
    '### Pass/fail thresholds',
    '',
    head('Criterion (green bar)'),
    sep,
    row(`Telemetry freshness: cycle headroom < ${t.headroomGreenBelow ?? 0.7}`, (s) => `${fmt(s.headroomRatio, 3)} ${verdictCell(s.verdict.telemetryFreshness)}`)
  ]
  const hasWritePath = runs.some((r) => r.summary?.verdict?.actionE2eP99)
  if (hasWritePath) {
    lines.push(
      row(`Routine action e2e p99 ≤ ${t.actionE2eP99GreenMs ?? 500} ms`, (s) => measured(s.actionE2eP99Ms, ' ms', s.verdict.actionE2eP99)),
      row(`Fleet-wide action, slowest run ≤ ${fmt(t.fleetActionGreenMs ?? 60000)} ms`, (s) => fleetCell(s.fleet, s.verdict.fleetAction)),
      row(`Kernel action capacity ≥ ${t.actionCapacityTargetPerSec ?? 50}/s`, (s) => measured(s.capacityPerSec, '/s', s.verdict.actionCapacity))
    )
  } else {
    lines.push(row('Action accept p99 under flood ≤ 2000 ms (pre-write-path harness)', (s) => `${fmt(s.legacyActionSubmitP99Ms)} ms ${verdictCell(s.verdict.actionSubmitP99)}`))
  }
  lines.push(
    row('Steady-state CPU, busiest process ≤ 80%', (s) => `${fmt(s.busiestCpuPct)}% ${verdictCell(s.verdict.steadyCpu)}`),
    row('Rejected + timed-out + not executed = 0', (s) => `${s.rejected + s.timedOut + (s.notExecuted || 0)} ${verdictCell(s.verdict.rejectsPlusTimeouts)}`),
    row('RSS slope (indicative on a short soak)', (s) => `${fmt(s.rssSlopeMiBPerHour, 0)} MiB/h ${verdictCell(s.verdict.rssSlope)}`),
    row('**Overall**', (s) => `**${String(s.verdict.overall || '?').toUpperCase()}**`),
    '',
    '### Key metrics',
    '',
    head('Metric'),
    sep,
    row('Sustained telemetry reads/s', (s) => fmt(s.readsPerSec)),
    row('Telemetry read p99, direct / via Gateway (ms)', (s) => `${fmt(s.readP99Ms)} / ${fmt(s.gatewayReadP99Ms)}`)
  )
  if (hasWritePath) {
    lines.push(
      row('Routine actions: rate, outcomes', (s) => (s.routine ? `${s.routine.ratePerSec}/s, ${Object.entries(s.routine.outcomes).map(([k, v]) => `${v} ${k}`).join(', ')}` : '—')),
      row('Action execution p99 (ms)', (s) => fmt(s.actionExecP99Ms)),
      row('Fleet-wide runs: commands succeeded / failed', (s) => (s.fleet ? `${fmt(s.fleet.succeeded)} / ${fmt(s.fleet.failed)}` : '—')),
      row('Kernel action capacity / ceiling (per s)', (s) => `${fmt(s.capacityPerSec)} / ${fmt(s.ceilingPerSec)}`)
    )
  }
  lines.push(
    row('Sum of process RSS, excluding mocks (MiB)', (s) => fmt(s.rssSumMiB, 0)),
    row('CPU, all MDK processes (% of 1 core)', (s) => fmt(s.cpuSumPct)),
    row('Worker restart → reads served again (ms)', (s) => fmt(s.workerRestartMs)),
    row('Kernel restart → reads served again (ms)', (s) => fmt(s.kernelRestartMs))
  )
  return lines
}

/**
 * Each lockfile's production tree is clean only when its production audit ran and
 * found nothing, or, with no production audit (node_modules absent), when the
 * all-deps audit itself ran clean, since that covers production too. An errored
 * audit, or findings that may or may not be production, are said so.
 */
export function productionTreeState (audits) {
  const dirs = [...new Set(audits.map((a) => a.cwd))]
  return dirs.map((cwd) => {
    const prod = audits.find((a) => a.cwd === cwd && a.production)
    const all = audits.find((a) => a.cwd === cwd && !a.production)
    if (prod) return { cwd, state: prod.summary?.error ? 'errored' : prod.summary?.total ? 'findings' : 'clean' }
    if (!all || all.summary?.error) return { cwd, state: all ? 'errored' : 'unchecked' }
    return { cwd, state: all.summary?.total ? 'unchecked' : 'clean' }
  })
}

function productionTreeText (audits) {
  const states = productionTreeState(audits)
  const of = (state) => states.filter((s) => s.state === state).map((s) => `\`${s.cwd}\``)
  if (states.every((s) => s.state === 'clean')) return 'Production trees are clean'
  const parts = []
  if (of('findings').length) parts.push(`production findings in ${of('findings').join(', ')}`)
  if (of('errored').length) parts.push(`audit **errored** for ${of('errored').join(', ')}`)
  if (of('unchecked').length) parts.push(`production tree **not checked separately** for ${of('unchecked').join(', ')} (no node_modules, and the all-deps audit has findings)`)
  if (of('clean').length) parts.push(`clean: ${of('clean').join(', ')}`)
  return `Production trees: ${parts.join('; ')}`
}

function atAGlance (results, blueprint, statuses) {
  const word = (k) => `**${STATUS_WORD[statuses[k] || 'not run']}.**`
  const lines = []
  const audits = results.deps?.audits || []
  if (audits.length) {
    const parts = audits.filter((a) => !a.production).map((a) => `\`${a.cwd}\`: ${auditLabel(a.summary)}`)
    lines.push(`- npm dependency vulnerabilities: ${word('vulnerabilities')} ${parts.join('; ')}. ${productionTreeText(audits)}`)
  } else lines.push('- npm dependency vulnerabilities: **NOT RUN**')
  if (results.review) {
    const added = (results.review.lockDiffs || []).flatMap((d) => d.diff?.added || []).filter((a) => a.production).length
    const outside = (results.review.licenses || []).reduce((n, l) => n + l.outside.length, 0)
    const excepted = (results.review.licenses || []).reduce((n, l) => n + (l.exceptions?.length || 0), 0)
    lines.push(`- Dependency review: ${word('dependencyReview')} ${added} new runtime dependenc${added === 1 ? 'y' : 'ies'} since \`${results.review.baseline ?? '?'}\`, ` +
      `${outside} licence(s) outside the allowlist${excepted ? `, ${excepted} accepted by a scoped exception` : ''}, ` +
      `${(results.review.unpinnedActions || []).length} unpinned action ref(s)`)
  } else lines.push('- Dependency review: **NOT RUN**')
  const ws = (results.tests?.workspaces || []).filter((w) => !w.superseded)
  if (ws.length) {
    const total = ws.reduce((n, w) => n + (w.parsed?.totals?.total || 0), 0)
    const failed = ws.reduce((n, w) => n + (w.parsed?.totals?.failed || 0), 0)
    const red = ws.filter((w) => w.exitCode !== 0).map((w) => w.name)
    lines.push(`- Unit and integration tests: ${word('tests')} ${fmt(total)} tests across ${ws.length} runs, ${fmt(failed)} failures` +
      `${red.length ? `; non-zero exit: ${red.map((n) => `\`${n}\``).join(', ')}` : ''}${results.tests.workspaces.some((w) => w.superseded) ? '. The UI passed only on a re-run, see 3.2' : ''}`)
  } else lines.push('- Unit and integration tests: **NOT RUN**')
  if (results.security) {
    const suites = results.security.suites || []
    const ran = suites.filter((x) => x.workspaceExitCode != null).length
    lines.push(`- Security tests: ${word('securityTests')} ${suites.length} security suites tracked, ${ran} with a workspace result from section 3`)
  } else lines.push('- Security tests: **NOT RUN**')
  if (blueprint?.controls?.length) {
    const drift = blueprint.controls.filter((c) => c.status === 'DRIFT')
    lines.push(`- Security blueprint conformance: **${blueprint.controls.length} controls checked: ${blueprint.controls.length - drift.length} match, ${drift.length} drift.**` +
      `${drift.length ? ` ${drift.map((d) => d.control).join('; ')}` : ''}`)
  } else lines.push('- Security blueprint conformance: **NOT REVIEWED** (manual step, see 4.2)')
  if (results.bench?.runs?.length) {
    const desc = results.bench.runs.map((r) => `${r.summary?.workerCount ?? r.workers} W ${String(r.summary?.verdict?.overall || 'error').toUpperCase()}`).join(', ')
    lines.push(`- Performance (${results.bench.devices} devices): ${word('benchmark')} ${desc}`)
  } else lines.push('- Performance and benchmark: **NOT RUN**')
  return lines
}

/** Follow-ups the data implies. The agent adds judgement calls through notes.followUps. */
export function autoFollowUps (results, blueprint) {
  const out = []
  for (const a of results.deps?.audits || []) {
    if (a.production) continue
    for (const f of a.summary?.findings || []) {
      out.push(`Resolve the ${f.severity} advisory in \`${f.name}\` (\`${a.cwd}\`)${typeof f.fixAvailable === 'string' ? ` with ${f.fixAvailable}` : f.fixAvailable ? '; a fix is available' : ''}`)
    }
  }
  for (const d of blueprint?.drifts || []) out.push(`Resolve the blueprint drift: ${d.title}`)
  for (const d of results.review?.lockDiffs || []) {
    const prodDown = (d.diff?.downgrades || []).filter((x) => x.production).length
    if (prodDown) out.push(`Review the ${prodDown} runtime version downgrade(s) in \`${d.lockfile}\` since \`${results.review.baseline}\``)
  }
  for (const u of results.review?.unpinnedActions || []) out.push(`Pin \`${u.uses}\` (\`${u.file}:${u.line}\`) to a commit SHA`)
  for (const w of results.tests?.workspaces || []) {
    if (w.exitCode !== 0 && !w.superseded) out.push(`Fix the failing tests in \`${w.name}\` (log: \`${w.log}\`)`)
  }
  for (const r of results.bench?.runs || []) {
    if (r.summary?.verdict?.overall === 'red') {
      const red = Object.entries(r.summary.verdict).filter(([k, v]) => v === 'red' && k !== 'overall').map(([k]) => k)
      out.push(`Investigate the red benchmark criteria in \`${r.id}\`: ${red.join(', ')}`)
    }
  }
  if (results.review?.missingTools?.length) out.push(`Install ${results.review.missingTools.map((t) => `\`${t}\``).join(', ')} to complete the scanner checklist`)
  return [...new Set(out)]
}

/**
 * The whole report. `notes` is the agent's own write-up (all optional):
 * { title, summary[], sections: { "<n>": string[] }, followUps[], artifacts[] }.
 * Text in `notes.sections[n]` is appended to section n as written.
 */
export function renderReport (results, { blueprint = null, notes = {} } = {}) {
  const date = results.date || new Date().toISOString().slice(0, 10)
  const version = results.env?.mdkVersion ? `MDK ${results.env.mdkVersion} ` : 'MDK '
  const statuses = sectionStatuses(results, blueprint)
  const extra = (n) => (notes.sections?.[n]?.length ? ['', ...notes.sections[n]] : [])
  const followUps = [...autoFollowUps(results, blueprint), ...(notes.followUps || [])]
  const lines = [
    `# ${notes.title || `${version}local verification report (${date})`}`,
    '',
    'Every check below ran locally against this checkout with the `mdk-validation-suite` skill. Nothing was committed to git.',
    `Raw results and logs: \`${results.outDir ?? '?'}\`.`,
    '',
    ...renderEnv(results.env, results.phaseRuns),
    '## Results at a glance',
    '',
    ...atAGlance(results, blueprint, statuses),
    ...(notes.summary || []),
    ...sectionHeader(1, 'npm dependency vulnerabilities'),
    ...renderVulnerabilities(results.deps),
    ...extra('1'),
    ...sectionHeader(2, 'Dependency review'),
    ...renderReview(results.review),
    ...extra('2'),
    ...sectionHeader(3, 'Unit and integration tests'),
    ...renderTests(results.tests),
    ...extra('3'),
    ...sectionHeader(4, 'Security tests'),
    ...renderSecurity(results.security, blueprint),
    ...extra('4'),
    ...sectionHeader(5, `Performance and benchmark tests${results.bench?.devices ? ` (${results.bench.devices} devices)` : ''}`),
    ...renderBenchmark(results.bench),
    ...extra('5')
  ]
  for (const [n, body] of Object.entries(notes.sections || {})) {
    if (Number(n) > 5 && body?.length) lines.push('', '---', '', ...body)
  }
  lines.push('', '## Recommended follow-ups', '')
  if (followUps.length) followUps.forEach((f, i) => lines.push(`${i + 1}. ${f}`))
  else lines.push('None.')
  lines.push('', '## Artifacts', '', `- Raw results: \`${results.outDir ?? '?'}/results.json\`, logs under \`${results.outDir ?? '?'}/logs/\``)
  for (const r of results.bench?.runs || []) lines.push(`- Benchmark report (gitignored): \`backend/tests/benchmark/results/${r.id}.{md,json}\``)
  if (results.env?.git?.changedByRun?.length) {
    lines.push(`- Tracked files changed during the run: ${results.env.git.changedByRun.map((x) => `\`${x}\``).join(', ')}`)
  }
  for (const a of notes.artifacts || []) lines.push(`- ${a}`)
  return lines.join('\n') + '\n'
}
