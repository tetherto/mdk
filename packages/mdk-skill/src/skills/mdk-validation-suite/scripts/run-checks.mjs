#!/usr/bin/env node
// Run the MDK local validation checks and write <out>/results.json plus a log per command.
//
//   node run-checks.mjs                                    # every phase, 1280 devices on 1, 2 and 4 Workers
//   node run-checks.mjs --phases deps,review               # just the dependency checks
//   node run-checks.mjs --phases bench --devices 2000 --workers 4 --out <dir> --resume
//
// Flags:
//   --repo <dir>          MDK monorepo root (default: the current directory)
//   --out <dir>           results directory (default: <tmp>/mdk-validation-<date>-<time>)
//   --resume              add to an existing <out>/results.json; phases you run replace their earlier results,
//                         except a tests rerun with --only/--skip, which replaces just the workspaces it ran
//   --allow-mixed-commits with --resume: allow a checkout at a different commit than the saved results;
//                         each phase records the commit it ran on and the report lists them
//   --phases <list>       deps,review,tests,security,bench (default: all; env is always collected)
//   --baseline <ref>      git ref the lockfile diff compares against (default: the last v* tag before HEAD)
//   --only <locs>         tests phase: run only these workspace locations (comma-separated; `ui` and `root` allowed)
//   --skip <locs>         tests phase: skip these workspace locations
//   --no-ui-build         tests phase: do not rebuild ui/ before its tests
//   --devices <n>         bench phase: device count (default 1280)
//   --workers <list>      bench phase: Worker counts, one run each (default 1,2,4)
//   --with-npx            deps phase: also run CI's audit-ci gate through npx (downloads audit-ci)
//
// Writes nothing to tracked files. Side effects inside the repo, all gitignored: the harness's
// results/ and .mdk-data/, config/benchmark.config.json when it is missing, and ui/packages/*/dist
// when ui/ is rebuilt. Never commits.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  parseGaps,
  parseTestLog,
  phaseCounts,
  summarizeAudit,
  licenseTally,
  nonRegistryResolved,
  installScripts,
  lockDiff,
  unpinnedActions,
  summarizeBenchmark,
  sectionStatuses,
  suiteResults,
  mergeTestWorkspaces
} from './lib.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const ALL_PHASES = ['deps', 'review', 'tests', 'security', 'bench']
const SCANNERS = ['gitleaks', 'semgrep', 'trivy', 'osv-scanner']
const SECRET_LIKE = /(\.pem|\.key|\.p12|\.pfx|(^|\/)id_(rsa|ed25519|ecdsa))$|(^|\/)\.env(\.[^/]*)?$/

// ---------------------------------------------------------------------------
// args

const argv = process.argv.slice(2)
const flags = {}
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (!a.startsWith('--')) usage(`unexpected argument ${a}`)
  const key = a.slice(2)
  if (['resume', 'no-ui-build', 'with-npx', 'allow-mixed-commits', 'help'].includes(key)) flags[key] = true
  else if (['repo', 'out', 'phases', 'baseline', 'only', 'skip', 'devices', 'workers'].includes(key)) {
    if (argv[i + 1] == null) usage(`${a} needs a value`)
    flags[key] = argv[++i]
  } else usage(`unknown flag ${a}`)
}
if (flags.help) usage()

function usage (err) {
  const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1)
  const head = lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')
  if (err) console.error(`run-checks: ${err}\n`)
  console.error(head)
  process.exit(err ? 2 : 0)
}

const REPO = path.resolve(flags.repo || process.cwd())
const rootPkgPath = path.join(REPO, 'package.json')
if (!fs.existsSync(rootPkgPath) || !fs.existsSync(path.join(REPO, 'backend', 'tests', 'benchmark'))) {
  usage(`${REPO} is not the MDK monorepo root (needs package.json and backend/tests/benchmark); pass --repo`)
}
const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'))

const phases = flags.phases ? flags.phases.split(',').map((s) => s.trim()).filter(Boolean) : ALL_PHASES
for (const p of phases) if (!ALL_PHASES.includes(p)) usage(`unknown phase ${p} (expected ${ALL_PHASES.join(', ')})`)

const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const DATE = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const STAMP = `${DATE.replaceAll('-', '')}`
const OUT = path.resolve(flags.out || path.join(os.tmpdir(), `mdk-validation-${DATE}-${pad(now.getHours())}${pad(now.getMinutes())}`))
const RESULTS = path.join(OUT, 'results.json')

if (fs.existsSync(OUT) && fs.readdirSync(OUT).length && !flags.resume) {
  usage(`${OUT} is not empty; pass --resume to add to it, or choose another --out`)
}
fs.mkdirSync(path.join(OUT, 'logs'), { recursive: true })

const results = flags.resume && fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, 'utf8')) : {}
results.date = results.date || DATE
results.outDir = OUT
results.repo = REPO

function save () {
  results.statuses = sectionStatuses(results)
  fs.writeFileSync(RESULTS, JSON.stringify(results, null, 2) + '\n')
}

// ---------------------------------------------------------------------------
// process helpers

// Repo-relative for paths inside the checkout, absolute for everything else (the results dir is usually outside it).
function rel (p) {
  const r = path.relative(REPO, p)
  if (r.startsWith('..') || path.isAbsolute(r)) return p
  return r.split(path.sep).join('/') || '.'
}

function capture (cmd, args, { cwd = REPO } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
}

/** Run a command with stdout+stderr to a log file. Returns { exitCode, seconds, log, output }. */
function run (label, cmd, args, { cwd = REPO, log, timeoutMs = 60 * 60 * 1000, stdoutFile = null } = {}) {
  fs.mkdirSync(path.dirname(log), { recursive: true })
  const logFd = fs.openSync(log, 'w')
  const outFd = stdoutFile ? fs.openSync(stdoutFile, 'w') : logFd
  process.stderr.write(`→ ${label} ... `)
  const t0 = Date.now()
  const r = spawnSync(cmd, args, { cwd, stdio: ['ignore', outFd, logFd], timeout: timeoutMs, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } })
  fs.closeSync(logFd)
  if (stdoutFile) fs.closeSync(outFd)
  const seconds = Math.round((Date.now() - t0) / 1000)
  const exitCode = r.status ?? (r.signal ? 124 : 1)
  process.stderr.write(`exit ${exitCode} (${seconds} s)\n`)
  return { exitCode, seconds, log: rel(log), output: fs.readFileSync(log, 'utf8') }
}

function has (tool) {
  return capture('sh', ['-c', `command -v ${tool}`]).code === 0
}

function logPath (...parts) {
  return path.join(OUT, 'logs', ...parts)
}

function slug (s) {
  return s.replace(/[^a-zA-Z0-9.-]+/g, '_')
}

function trackedFiles (pattern) {
  return capture('git', ['ls-files', ...(pattern ? [pattern] : [])]).stdout.split('\n').filter(Boolean)
}

// Every tracked lockfile, examples included: examples/mdk-ui-shell-template is the
// dashboard scaffold users start from, so its dependencies ship to them.
function lockfiles () {
  return trackedFiles('*package-lock.json')
    .map((f) => path.dirname(f))
    .sort((a, b) => (a === '.' ? -1 : b === '.' ? 1 : a.localeCompare(b)))
}

function readJson (file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

// ---------------------------------------------------------------------------
// env (always)

function trackedChanges () {
  return capture('git', ['status', '--porcelain', '--untracked-files=no']).stdout.split('\n').filter(Boolean).map((l) => l.slice(3))
}

function collectEnv () {
  const git = {
    branch: capture('git', ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim(),
    commit: capture('git', ['rev-parse', '--short', 'HEAD']).stdout.trim(),
    subject: capture('git', ['log', '-1', '--format=%s']).stdout.trim(),
    dirtyAtStart: trackedChanges()
  }
  const cpus = os.cpus()
  let osName = `${os.type()} ${os.release()}`
  if (process.platform === 'darwin') {
    const v = capture('sw_vers', ['-productVersion']).stdout.trim()
    const b = capture('sw_vers', ['-buildVersion']).stdout.trim()
    if (v) osName = `macOS ${v}${b ? ` (${b})` : ''}`
  }
  const df = capture('df', ['-h', REPO]).stdout.trim().split('\n').at(-1)?.split(/\s+/)
  let runningStack = null
  if (has('pm2')) {
    const list = readJsonText(capture('pm2', ['jlist']).stdout)
    runningStack = Array.isArray(list) ? (list.length ? `${list.length} PM2 process(es): ${list.map((p) => p.name).join(', ')}` : 'none (PM2 has no processes)') : null
  }
  return {
    mdkVersion: rootPkg.version,
    git,
    host: {
      cpuModel: cpus[0]?.model?.trim(),
      cpuCoresLogical: cpus.length,
      ramGiB: Math.round(os.totalmem() / 1024 ** 3),
      os: osName,
      arch: process.arch,
      disk: df && df.length >= 5 ? `${df[1]} total, ${df[3]} free (${df[4]} used)` : null
    },
    node: process.version,
    npm: capture('npm', ['-v']).stdout.trim(),
    runningStack
  }
}

function readJsonText (text) {
  try { return JSON.parse(text) } catch { return null }
}

// ---------------------------------------------------------------------------
// deps: npm audit

function auditOne (cwd, production, lockOnly) {
  const args = ['audit', '--json', ...(production ? ['--omit=dev'] : []), ...(lockOnly ? ['--package-lock-only'] : [])]
  const name = `audit-${slug(cwd)}${production ? '-prod' : ''}`
  const jsonFile = logPath('deps', `${name}.json`)
  const r = run(`npm ${args.join(' ')} (${cwd})`, 'npm', args, { cwd: path.join(REPO, cwd), log: logPath('deps', `${name}.log`), stdoutFile: jsonFile })
  return {
    cwd,
    production,
    command: `npm ${args.join(' ')}`,
    exitCode: r.exitCode,
    json: rel(jsonFile),
    summary: summarizeAudit(readJson(jsonFile) || { error: { summary: 'no JSON output, see the log' } })
  }
}

function phaseDeps () {
  const dirs = lockfiles()
  const audits = []
  const signatures = []
  const auditCi = []
  for (const dir of dirs) {
    const installed = fs.existsSync(path.join(REPO, dir, 'node_modules'))
    audits.push(auditOne(dir, false, !installed))
    if (installed) audits.push(auditOne(dir, true, false))
  }
  for (const dir of dirs.filter((d) => fs.existsSync(path.join(REPO, d, 'node_modules')))) {
    const r = run(`npm audit signatures (${dir})`, 'npm', ['audit', 'signatures'], { cwd: path.join(REPO, dir), log: logPath('deps', `signatures-${slug(dir)}.log`) })
    const verified = r.output.match(/(\d+) packages? have verified registry signatures/)
    const attested = r.output.match(/(\d+) packages? have verified attestations/)
    const e404 = r.output.match(/E404[^\n]*/)
    signatures.push({
      cwd: dir,
      command: 'npm audit signatures',
      exitCode: r.exitCode,
      log: r.log,
      note: [
        verified ? `${verified[1]} verified registry signatures` : null,
        attested ? `${attested[1]} verified attestations` : null,
        e404 ? `aborted: \`${e404[0].trim().slice(0, 160)}\` (registry advertises an attestation it does not serve; CI treats this as WARN)` : null
      ].filter(Boolean).join(', ')
    })
  }
  const auditCiConfig = path.join(REPO, '.github', 'scripts', 'audit-ci.jsonc')
  if (flags['with-npx'] && fs.existsSync(auditCiConfig)) {
    for (const dir of dirs.filter((d) => d === '.' || d === 'ui')) {
      const r = run(`audit-ci (${dir})`, 'npx', ['--yes', 'audit-ci@7.1.0', '--config', auditCiConfig], { cwd: path.join(REPO, dir), log: logPath('deps', `audit-ci-${slug(dir)}.log`) })
      auditCi.push({ cwd: dir, exitCode: r.exitCode, log: r.log })
    }
  }
  results.deps = { audits, signatures, auditCi }
}

// ---------------------------------------------------------------------------
// review: dependency review

function defaultBaseline () {
  const atHead = capture('git', ['tag', '--points-at', 'HEAD', '--list', 'v*']).stdout.trim()
  const from = atHead ? 'HEAD^' : 'HEAD'
  const r = capture('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*', from])
  return r.code === 0 ? r.stdout.trim() : null
}

function phaseReview () {
  const scripts = []
  for (const name of ['check:deps', 'check:lockfiles']) {
    if (!rootPkg.scripts?.[name]) continue
    const r = run(`npm run ${name}`, 'npm', ['run', name], { log: logPath('review', `${slug(name)}.log`) })
    scripts.push({ command: `npm run ${name}`, exitCode: r.exitCode, log: r.log })
  }

  const baseline = flags.baseline || defaultBaseline()
  const dirs = lockfiles()
  const lockDiffs = []
  const licenses = []
  const nonRegistry = []
  const installs = []
  for (const dir of dirs) {
    const lockfile = dir === '.' ? 'package-lock.json' : `${dir}/package-lock.json`
    const lock = readJson(path.join(REPO, lockfile))
    if (!lock) continue
    licenses.push({ lockfile, ...licenseTally(lock) })
    nonRegistry.push({ lockfile, entries: nonRegistryResolved(lock) })
    installs.push({ lockfile, packages: installScripts(lock) })
    if (baseline && (dir === '.' || dir === 'ui')) {
      const old = capture('git', ['show', `${baseline}:${lockfile}`])
      const oldLock = old.code === 0 ? readJsonText(old.stdout) : null
      lockDiffs.push(oldLock ? { lockfile, diff: lockDiff(oldLock, lock) } : { lockfile, error: `not in ${baseline}` })
    }
  }

  const actionFiles = {}
  for (const f of trackedFiles('.github')) {
    if (/^\.github\/(workflows\/[^/]+|actions\/.+\/action)\.ya?ml$/.test(f)) actionFiles[f] = fs.readFileSync(path.join(REPO, f), 'utf8')
  }

  results.review = {
    baseline,
    scripts,
    lockDiffs,
    licenses,
    nonRegistry,
    installScripts: installs,
    unpinnedActions: unpinnedActions(actionFiles),
    missingTools: SCANNERS.filter((t) => !has(t))
  }
}

// ---------------------------------------------------------------------------
// tests

function listWorkspaces () {
  const r = capture('npm', ['query', '.workspace'])
  const list = readJsonText(r.stdout) || []
  return list.filter((w) => w.scripts?.test).map((w) => w.location).sort()
}

function testEntry (name, command, r, group = 'root') {
  const parsed = parseTestLog(r.output)
  const gaps = parseGaps({ exitCode: r.exitCode, parsed })
  if (gaps.length) process.stderr.write(`  ! ${name}: counts may be short: ${gaps.join('; ')}\n`)
  return {
    name,
    group,
    command,
    exitCode: r.exitCode,
    seconds: r.seconds,
    log: r.log,
    parsed,
    unit: phaseCounts(parsed, 'unit'),
    integration: phaseCounts(parsed, 'integration')
  }
}

function phaseTests () {
  const only = flags.only ? new Set(flags.only.split(',')) : null
  const skip = new Set((flags.skip || '').split(',').filter(Boolean))
  const want = (loc) => (!only || only.has(loc)) && !skip.has(loc)
  const workspaces = []
  const commands = []

  for (const loc of listWorkspaces().filter(want)) {
    const r = run(`npm run test -w ${loc}`, 'npm', ['run', 'test', '-w', loc], { log: logPath('tests', `${slug(loc)}.log`) })
    workspaces.push(testEntry(loc, `npm run test -w ${loc}`, r))
  }
  commands.push('for each root workspace with a test script:  npm run test -w <workspace>')

  if (rootPkg.scripts?.['test:scripts'] && want('root')) {
    const r = run('npm run test:scripts', 'npm', ['run', 'test:scripts'], { log: logPath('tests', 'root-test-scripts.log') })
    workspaces.push(testEntry('root `test:scripts`', 'npm run test:scripts', r))
    commands.push('npm run test:scripts')
  }

  if (fs.existsSync(path.join(REPO, 'ui', 'package.json')) && want('ui')) {
    // ui/ tests import the packages' built dist/, and turbo's test task does not depend on build,
    // so a stale dist/ fails tests that pass in CI. Rebuild first unless told not to.
    const build = () => run('npm --prefix ui run build', 'npm', ['--prefix', 'ui', 'run', 'build'], { log: logPath('tests', 'ui-build.log') })
    const test = (file) => run('npm --prefix ui run test -- --continue', 'npm', ['--prefix', 'ui', 'run', 'test', '--', '--continue'], { log: logPath('tests', file) })
    const testCmd = 'npm --prefix ui run test -- --continue   # turbo test across ui/packages'
    if (!flags['no-ui-build']) {
      const b = build()
      commands.push('npm --prefix ui run build                # ui tests import built dist/; a stale build gives false failures')
      if (b.exitCode !== 0) workspaces.push({ name: 'ui build', group: 'ui', command: 'npm --prefix ui run build', exitCode: b.exitCode, seconds: b.seconds, log: b.log, parsed: { suites: [], totals: { passed: 0, total: 0, failed: 0 } } })
      workspaces.push(testEntry('ui', testCmd, test('ui.log'), 'ui'))
    } else {
      const first = testEntry('ui', testCmd, test('ui.log'), 'ui')
      workspaces.push(first)
      if (first.exitCode !== 0) {
        first.superseded = true
        first.note = 'ran against the existing dist/, which may be stale; rebuilt and re-ran'
        const b = build()
        if (b.exitCode === 0) workspaces.push(testEntry('ui (after rebuild)', testCmd, test('ui-rerun.log'), 'ui'))
        else first.superseded = false
      }
    }
    commands.push(testCmd)
  }

  // A partial rerun (--only / --skip) on top of saved results replaces only the
  // workspaces it ran; a full run replaces the phase.
  const previous = flags.resume && (flags.only || flags.skip) ? results.tests : null
  results.tests = previous
    ? {
        commands: [...new Set([...(previous.commands || []), ...commands])],
        logDir: rel(logPath('tests')),
        workspaces: mergeTestWorkspaces(previous.workspaces, workspaces),
        partialReruns: [...(previous.partialReruns || []), { at: new Date().toISOString(), workspaces: [...new Set(workspaces.map((w) => (w.group === 'ui' ? 'ui' : w.name)))] }]
      }
    : { commands, logDir: rel(logPath('tests')), workspaces }
}

// ---------------------------------------------------------------------------
// security

function phaseSecurity () {
  const spec = readJson(path.join(SCRIPT_DIR, '..', 'references', 'security-suites.json')) || { suites: [] }
  const suites = suiteResults(spec.suites.map((s) => ({ ...s, exists: fs.existsSync(path.join(REPO, s.path)) })), results.tests?.workspaces)
  const allowed = new Set(spec.allowedTrackedSecretLike || [])
  const secretLike = trackedFiles().filter((f) => SECRET_LIKE.test(f))
  const tools = []
  if (has('gitleaks')) {
    // --exit-code 3 separates "leaks found" (3) from gitleaks failing (any other non-zero).
    const report = logPath('security', 'gitleaks.json')
    const r = run('gitleaks detect', 'gitleaks', ['detect', '--no-banner', '--redact', '--exit-code', '3', '--source', REPO, '--report-path', report], { log: logPath('security', 'gitleaks.log') })
    const found = readJson(report)
    const outcome = r.exitCode === 0 ? 'clean' : r.exitCode === 3 ? 'findings' : 'error'
    tools.push({
      command: 'gitleaks detect --redact',
      exitCode: r.exitCode,
      outcome,
      findings: outcome === 'findings' && Array.isArray(found) ? found.length : null,
      log: rel(outcome === 'error' ? logPath('security', 'gitleaks.log') : report)
    })
  }
  results.security = {
    suites,
    trackedSecrets: secretLike.filter((f) => !allowed.has(f)),
    allowedSecrets: secretLike.filter((f) => allowed.has(f)),
    tools
  }
}

// ---------------------------------------------------------------------------
// bench

function phaseBench () {
  const benchDir = path.join(REPO, 'backend', 'tests', 'benchmark')
  const devices = Number(flags.devices || 1280)
  const workerCounts = (flags.workers || '1,2,4').split(',').map(Number).filter((n) => n > 0)
  if (!Number.isInteger(devices) || devices <= 0) usage('--devices must be a positive integer')
  const notes = []
  const config = path.join(benchDir, 'config', 'benchmark.config.json')
  if (!fs.existsSync(config)) {
    fs.copyFileSync(path.join(benchDir, 'config', 'benchmark.config.json.example'), config)
    notes.push('config/benchmark.config.json was missing and was copied from the .example (gitignored). Fill its hardware block before quoting results.')
  }
  const runs = []
  for (const w of workerCounts) {
    let id = `cap-${devices}devices-${w}workers-${STAMP}`
    for (let n = 2; fs.existsSync(path.join(benchDir, 'results', `${id}.json`)); n++) id = `cap-${devices}devices-${w}workers-${STAMP}-r${n}`
    const args = ['processes/run-process.js', '--devices', String(devices), '--workers', String(w), '--id', id]
    const r = run(`benchmark ${id}`, process.execPath, args, { cwd: benchDir, log: logPath('bench', `${id}.log`), timeoutMs: 45 * 60 * 1000 })
    const json = readJson(path.join(benchDir, 'results', `${id}.json`))
    runs.push({
      id,
      workers: w,
      command: `node ${args.join(' ')}`,
      exitCode: r.exitCode,
      seconds: r.seconds,
      log: r.log,
      summary: json ? summarizeBenchmark(json) : null,
      error: json ? null : 'no results JSON (harness error, read the log)'
    })
    results.bench = { devices, runs, notes }
    save()
  }
  results.bench = { devices, runs, notes }
}

// ---------------------------------------------------------------------------

// The saved env describes the checkout the first phases ran on. A resumed run on a
// different commit is refused unless --allow-mixed-commits; either way each phase
// records the commit and tree state it ran on, so nothing is attributed to the wrong one.
const env = collectEnv()
const savedCommit = results.env?.git?.commit
if (flags.resume && savedCommit && savedCommit !== env.git.commit && !flags['allow-mixed-commits']) {
  usage(`${RESULTS} holds results from commit ${savedCommit}, but the checkout is at ${env.git.commit}. ` +
    'Check out that commit, use a new --out, or pass --allow-mixed-commits to keep both (each phase records its commit)')
}
if (!results.env) results.env = env
results.phaseRuns = results.phaseRuns || {}
save()
console.error(`mdk-validation-suite: ${phases.join(', ')} -> ${OUT}`)
const PHASES = { deps: phaseDeps, review: phaseReview, tests: phaseTests, security: phaseSecurity, bench: phaseBench }
for (const p of ALL_PHASES.filter((x) => phases.includes(x))) {
  console.error(`\n== ${p}`)
  results.phaseRuns[p] = { commit: env.git.commit, subject: env.git.subject, dirty: env.git.dirtyAtStart.length, node: env.node, startedAt: new Date().toISOString() }
  PHASES[p]()
  // Security quotes workspace exit codes from the tests phase: keep them current
  // when tests rerun without security.
  if (p === 'tests' && results.security && !phases.includes('security')) {
    results.security.suites = suiteResults(results.security.suites, results.tests.workspaces)
    results.security.refreshedFromTests = new Date().toISOString()
  }
  save()
}
const before = new Set(env.git.dirtyAtStart)
const changedNow = trackedChanges().filter((f) => !before.has(f))
results.env.git.changedByRun = [...new Set([...(results.env.git.changedByRun || []), ...changedNow])]
save()
if (results.env.git.changedByRun.length) console.error(`\nWARNING: tracked files changed during the run: ${results.env.git.changedByRun.join(', ')}`)
console.error(`\nresults: ${RESULTS}`)
console.error(`statuses: ${JSON.stringify(results.statuses)}`)
