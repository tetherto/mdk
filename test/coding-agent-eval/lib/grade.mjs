/**
 * Grades one run's workspace with the task's key: the architecture comparator on `answer.json`, or the build task's
 * own `keys/<id>/check.mjs`. The runner, the key verifier and CI's re-grade all call this, so they cannot disagree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { gradeArchitecture } from './grade-architecture.mjs'
import { EVAL_ROOT } from './workspace.mjs'

export async function gradeRun (task, workspace) {
  const keyDir = join(EVAL_ROOT, 'keys', task.id)
  if (task.kind === 'architecture') {
    const file = join(workspace, task.output)
    if (!existsSync(file)) return { pass: false, failures: [`${task.output} was not written`] }
    let answer
    try {
      answer = JSON.parse(readFileSync(file, 'utf8'))
    } catch (err) {
      return { pass: false, failures: [`${task.output} is not valid JSON: ${err.message}`] }
    }
    return gradeArchitecture(answer, JSON.parse(readFileSync(join(keyDir, 'key.json'), 'utf8')))
  }
  const { check } = await import(join(keyDir, 'check.mjs'))
  return check({ workspace })
}
