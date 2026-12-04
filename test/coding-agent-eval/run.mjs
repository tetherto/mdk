#!/usr/bin/env node
/**
 * The coding-agent eval runner. For each task and run: an empty workspace outside the repo with the published CLI,
 * `mdk skill add`, the task's starter if any, then one pinned test agent on the developer's own login. Afterwards it
 * grades the run with the task's key, checks the transcript for leaks, and records everything under
 * `results/<minor>/runs/<task>/<n>/`. Finished runs are kept, so running the same command again resumes.
 *
 *   node test/coding-agent-eval/run.mjs --release 0.15.0                 scored: every task, 3 runs, results/0.15/
 *   node test/coding-agent-eval/run.mjs --practice --tasks build-3-efficiency-route [--cli 0.16.0 | --cli ./mdk-cli.tgz]
 *
 * Options: --tasks a,b  --runs N  --tier frontier  --agent claude  --concurrency 3 (architecture runs at once)
 *          --no-sandbox  --accept-agent-version  --plan (print what would run, then stop)  --yes (no confirmation)
 */

import { createInterface } from 'node:readline/promises'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

import { AGENTS } from './lib/agents/index.mjs'
import { gradeRun } from './lib/grade.mjs'
import { findLeaks, privateRepoNames } from './lib/leaks.mjs'
import { PIN, minorOf, scorecard, taskSetHash } from './lib/scorecard.mjs'
import { EVAL_ROOT, WORK_ROOT, baseWorkspace, freshWorkspace, mdk, packOutputs, readTask, run } from './lib/workspace.mjs'

const REPO_ROOT = resolve(EVAL_ROOT, '../..')
const PRIVATE_REPOS = privateRepoNames(REPO_ROOT)

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(`--${name}`)
const opt = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback)

const practice = flag('practice')
const release = opt('release')
const tierName = opt('tier', PIN.gate.tier)
const agentName = opt('agent', PIN.gate.agent)
const sandbox = !flag('no-sandbox')
const concurrency = Number(opt('concurrency', 3))

function fail (msg) {
  console.error(`coding-agent-eval: ${msg}`)
  process.exit(1)
}

if (!practice && !release) fail('pass --release <version> for a scored run, or --practice')
if (!practice && opt('cli')) fail('--cli is for practice runs; a scored run always uses the release from npm')
const agent = AGENTS[agentName] || fail(`unknown agent "${agentName}"; supported: ${Object.keys(AGENTS).join(', ')}`)
const pin = (PIN.tiers[tierName] || {})[agentName] || fail(`pin.json has no ${tierName}/${agentName}`)

const allTasks = readdirSync(join(EVAL_ROOT, 'tasks')).sort()
const taskIds = opt('tasks') ? opt('tasks').split(',') : allTasks
for (const id of taskIds) if (!allTasks.includes(id)) fail(`no task "${id}"`)
if (!practice && opt('tasks')) fail('a scored run covers every task; use --practice to run some')
if (!practice && argv.some((a) => a === '--runs' || a.startsWith('--runs='))) {
  fail('a scored run uses the pinned run count; use --practice to vary runs')
}
const runs = Number(opt('runs', practice ? 1 : PIN.runsPerTask))
if (!Number.isInteger(runs) || runs < 1) fail(`--runs must be a positive integer, got ${opt('runs')}`)

const cli = practice ? opt('cli', 'latest') : release
if (!practice) {
  const latest = run('npm', ['view', '@tetherto/mdk-cli', 'version'], process.cwd()).trim()
  if (latest !== release) fail(`npm's latest @tetherto/mdk-cli is ${latest}, not ${release}. Score a release once it is published and still latest.`)
}

const agentVersion = agent.version()
if (agentVersion !== pin.agentVersion && !practice && !flag('accept-agent-version')) {
  fail(`${agentName} is ${agentVersion}, pin.json says ${pin.agentVersion}. Install the pinned version, or pass ` +
    '--accept-agent-version and update pin.json in the same PR (the trend restarts).')
}
if (sandbox && platform() === 'linux') {
  for (const bin of ['bwrap', 'socat']) {
    try { run('which', [bin], process.cwd()) } catch { fail(`the sandbox needs ${bin} (apt install bubblewrap socat), or pass --no-sandbox`) }
  }
}

const label = practice ? `practice-${new Date().toISOString().replace(/[:.]/g, '-')}` : minorOf(release)
const resultsDir = practice ? join(EVAL_ROOT, '.practice', label) : join(EVAL_ROOT, 'results', label)
const taskSet = taskSetHash()
const tasks = taskIds.map(readTask)
const allWorkspacePaths = tasks.flatMap((t) =>
  Array.from({ length: runs }, (_, i) => join(WORK_ROOT, 'runs', label, `${t.id}-${i + 1}`))
)

const pending = tasks.flatMap((task) => Array.from({ length: runs }, (_, i) => ({ task, n: i + 1 })))
  .filter(({ task, n }) => !existsSync(join(resultsDir, 'runs', task.id, String(n), 'grade.json')))

console.log(`${practice ? 'Practice' : `Release ${release}`} · ${tierName}/${agentName} (${pin.model}, ${pin.effort}) · ` +
  `agent ${agentVersion} · CLI ${cli} · task set ${taskSet}`)
console.log(`${pending.length} run(s) to do, ${tasks.length * runs - pending.length} already done · sandbox ${sandbox ? 'on' : 'OFF'} · results in ${resultsDir}`)
console.log('Each run uses your own login and plan usage.')
if (flag('plan')) process.exit(0)
if (pending.length && !flag('yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question('Proceed? (y/n) ')
  rl.close()
  if (!/^y/i.test(answer)) process.exit(0)
}

const base = baseWorkspace(cli)

async function runOne ({ task, n }) {
  const runDir = join(resultsDir, 'runs', task.id, String(n))
  const ws = join(WORK_ROOT, 'runs', label, `${task.id}-${n}`)
  const transcriptFile = join(WORK_ROOT, 'transcripts', label, `${task.id}-${n}.jsonl`)
  mkdirSync(runDir, { recursive: true })
  mkdirSync(dirname(transcriptFile), { recursive: true })
  freshWorkspace(base, ws, task)
  mdk(ws, ['skill', 'add', '--client', agentName])

  const prompt = readFileSync(join(EVAL_ROOT, 'tasks', task.id, 'prompt.txt'), 'utf8')
  const session = await agent.start({
    workspace: ws,
    prompt,
    model: pin.model,
    effort: pin.effort,
    transcriptFile,
    repoRoot: REPO_ROOT,
    denyPaths: allWorkspacePaths.filter((p) => p !== ws),
    sandbox,
    timeLimitMs: task.timeLimitMinutes * 60_000
  })
  const transcript = existsSync(transcriptFile) ? readFileSync(transcriptFile, 'utf8') : ''
  const log = agent.summarize(transcript)
  const leaks = findLeaks(log, {
    model: pin.model,
    agentVersion: practice || flag('accept-agent-version') ? agentVersion : pin.agentVersion,
    repoRoot: REPO_ROOT,
    privateRepos: PRIVATE_REPOS,
    home: homedir(),
    workspace: ws,
    workRoot: WORK_ROOT,
    transcript
  })
  // Before grading: app graders edit mdk.yaml to boot the stack, and the committed outputs are the agent's alone.
  packOutputs(ws, task, runDir)

  let grade
  try {
    grade = await gradeRun(task, ws)
  } catch (err) {
    grade = { pass: false, failures: [`grader crashed: ${err.message}`] }
  }
  if (leaks.length) grade = { pass: false, failures: [...grade.failures, ...leaks.map((l) => `leak: ${l}`)] }

  const installed = (pkg) => {
    try { return JSON.parse(readFileSync(join(ws, 'node_modules', pkg, 'package.json'), 'utf8')).version } catch { return null }
  }
  writeFileSync(join(runDir, 'transcript.jsonl.gz'), gzipSync(transcript))
  writeFileSync(join(runDir, 'run.json'), `${JSON.stringify({
    task: task.id,
    run: n,
    release: practice ? null : release,
    cli,
    versions: { mdkCli: installed('@tetherto/mdk-cli'), mdkSkill: installed('@tetherto/mdk-skill'), agent: agentVersion, node: process.version },
    pin: { tier: tierName, agent: agentName, ...pin },
    sandbox,
    taskSet,
    session: { exitCode: session.exitCode, timedOut: session.timedOut, durationMs: session.durationMs, stderr: session.stderr, ...log.result },
    init: log.init,
    toolCalls: log.toolCalls.length
  }, null, 2)}\n`)
  // grade.json last: its presence is what marks the run done for a resume.
  writeFileSync(join(runDir, 'grade.json'), `${JSON.stringify(grade, null, 2)}\n`)
  rmSync(ws, { recursive: true, force: true })
  rmSync(transcriptFile, { force: true })
  console.log(`${task.id} run ${n}/${runs} … ${grade.pass ? 'pass' : 'fail'}${session.timedOut ? ' (time limit)' : ''}`)
}

// Architecture runs touch no ports and go several at a time. Build runs boot stacks on fixed ports, so they go one at
// a time, in a chain that runs alongside the architecture pool.
const arch = pending.filter((p) => p.task.kind === 'architecture')
const build = pending.filter((p) => p.task.kind === 'build')
await Promise.all([
  ...Array.from({ length: Math.max(1, concurrency) }, async () => { while (arch.length) await runOne(arch.shift()) }),
  (async () => { for (const p of build) await runOne(p) })()
])

const grades = {}
for (const task of tasks) {
  grades[task.id] = Array.from({ length: runs }, (_, i) => {
    const file = join(resultsDir, 'runs', task.id, String(i + 1), 'grade.json')
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { pass: false }
  })
}
const card = scorecard({
  release: practice ? null : release,
  tier: tierName,
  agent: agentName,
  agentVersion,
  model: pin.model,
  effort: pin.effort,
  sandbox,
  grades,
  kinds: Object.fromEntries(tasks.map((t) => [t.id, t.kind])),
  taskSet,
  // A practice run may do fewer runs than a scored one; a task passes on the pin's rule, capped at the runs done.
  runsPerTask: runs,
  passOn: practice ? Math.min(PIN.passOn, runs) : PIN.passOn
})
const cardFile = join(resultsDir, 'scorecard.json')
if (existsSync(cardFile)) {
  // Issue links are added by hand during triage; a re-run keeps them.
  const old = JSON.parse(readFileSync(cardFile, 'utf8'))
  for (const [id, t] of Object.entries(card.tasks)) t.issues = (old.tasks && old.tasks[id] && old.tasks[id].issues) || []
}
writeFileSync(cardFile, `${JSON.stringify(card, null, 2)}\n`)
console.log(`architecture ${card.architecture} · build ${card.build} · ${cardFile}`)
for (const [id, t] of Object.entries(card.tasks)) if (!t.pass) console.log(`  failed: ${id} (${t.runs.map((r) => (r ? 'pass' : 'fail')).join(', ')})`)
