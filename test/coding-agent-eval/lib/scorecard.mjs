/**
 * The scorecard: per-task verdicts from per-run grades (a task passes on `passOn` of `runsPerTask`), the
 * architecture x/10 and build y/5 totals, and a hash of the task set so results are only compared like for like.
 * Pure apart from reading files, so the runner and CI's re-grade compute the same thing.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { EVAL_ROOT } from './workspace.mjs'

export const PIN = JSON.parse(readFileSync(join(EVAL_ROOT, 'pin.json'), 'utf8'))

const GRADER_FILES = [
  'lib/grade.mjs',
  'lib/grade-architecture.mjs',
  'lib/build-checks.mjs',
  'lib/scorecard.mjs'
]

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name)
  return statSync(full).isDirectory() ? walk(full) : [full]
})

/** sha256 over tasks/, keys/, and shared grading modules: any change to prompts, keys or grader rules changes it. */
export function taskSetHash (root = EVAL_ROOT) {
  const h = createHash('sha256')
  const files = [
    ...['tasks', 'keys'].flatMap((d) => walk(join(root, d))),
    ...GRADER_FILES.map((f) => join(root, f)).filter(existsSync)
  ].sort()
  for (const file of files) {
    h.update(relative(root, file)).update('\0').update(readFileSync(file)).update('\0')
  }
  return h.digest('hex').slice(0, 16)
}

export const minorOf = (version) => version.split('.').slice(0, 2).join('.')

/** `grades` is `{ [taskId]: [{ pass }, ...] }` in run order; `kinds` maps each task id to its kind. */
export function scorecard ({ release, tier, agent, agentVersion, model, effort, sandbox, grades, kinds, taskSet, runsPerTask = PIN.runsPerTask, passOn = PIN.passOn }) {
  if (!Number.isInteger(runsPerTask) || runsPerTask < 1 || !Number.isInteger(passOn) || passOn < 1 || passOn > runsPerTask) {
    throw new Error(`invalid runsPerTask=${runsPerTask}, passOn=${passOn}`)
  }
  const tasks = {}
  const totals = { architecture: { passed: 0, of: 0 }, build: { passed: 0, of: 0 } }
  for (const id of Object.keys(kinds).sort()) {
    const runs = (grades[id] || []).map((g) => g.pass === true)
    const pass = runs.length >= passOn && runs.filter(Boolean).length >= passOn
    tasks[id] = { kind: kinds[id], runs, pass, issues: [] }
    totals[kinds[id]].of++
    if (pass) totals[kinds[id]].passed++
  }
  return {
    release,
    taskSet,
    pin: { tier, agent, agentVersion, model, effort, runsPerTask, passOn },
    sandbox,
    architecture: `${totals.architecture.passed}/${totals.architecture.of}`,
    build: `${totals.build.passed}/${totals.build.of}`,
    tasks
  }
}
