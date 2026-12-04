#!/usr/bin/env node
/**
 * Full re-grade of committed results, by hand, for a reviewer who wants more than CI's fast check: runs that check
 * (lib/results.mjs), then rebuilds every build run's workspace from its `outputs.tgz` with the run's exact
 * dependencies and grades it again with the same code the runner used. Needs npm and boots stacks for the app tasks,
 * so it takes tens of minutes. No model is called.
 *
 *   node test/coding-agent-eval/regrade.mjs 0.15
 */

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { gradeRun } from './lib/grade.mjs'
import { checkResults } from './lib/results.mjs'
import { taskSetHash } from './lib/scorecard.mjs'
import { EVAL_ROOT, WORK_ROOT, baseWorkspace, readTask, restoreWorkspace } from './lib/workspace.mjs'

const minors = process.argv.slice(2)
if (minors.length === 0) {
  console.error('usage: regrade.mjs <minor> [<minor> ...]')
  process.exit(2)
}

const problems = []
for (const minor of minors) {
  const dir = join(EVAL_ROOT, 'results', minor)
  const card = JSON.parse(readFileSync(join(dir, 'scorecard.json'), 'utf8'))
  console.log(`results/${minor}: architecture ${card.architecture} · build ${card.build}`)
  problems.push(...checkResults(dir, { evalRoot: EVAL_ROOT, currentTaskSet: taskSetHash() }).map((p) => `${minor}: ${p}`))

  const base = baseWorkspace(card.release)
  for (const [id, t] of Object.entries(card.tasks)) {
    if (t.kind !== 'build') continue
    for (let n = 1; n <= card.pin.runsPerTask; n++) {
      const runDir = join(dir, 'runs', id, String(n))
      if (!existsSync(join(runDir, 'grade.json'))) continue // checkResults already reports it
      const committed = JSON.parse(readFileSync(join(runDir, 'grade.json'), 'utf8'))
      const ws = join(WORK_ROOT, 'regrade', `${minor}-${id}-${n}`)
      let grade
      try {
        grade = await gradeRun(readTask(id), restoreWorkspace(base, ws, readTask(id), join(runDir, 'outputs.tgz')))
      } catch (err) {
        grade = { pass: false, failures: [`re-grade crashed: ${err.message}`] }
      } finally {
        rmSync(ws, { recursive: true, force: true })
      }
      // A committed fail may also be a leak, which the grader cannot see; only a committed pass must re-grade as one.
      if (committed.pass && !grade.pass) problems.push(`${minor}: ${id} run ${n} committed pass, re-grades as fail: ${grade.failures.join('; ').slice(0, 400)}`)
      console.log(`  ${id} run ${n}: ${grade.pass ? 'pass' : 'fail'} (committed ${committed.pass ? 'pass' : 'fail'})`)
    }
  }
}

for (const p of problems) console.log(`  ✗ ${p}`)
console.log(problems.length ? `regrade FAILED (${problems.length} problem(s))` : 'regrade OK')
process.exit(problems.length ? 1 : 0)
