/**
 * CI's check of one release's committed results, in seconds and without the network: the scorecard follows from
 * its runs' grades, every architecture answer re-grades to the committed verdict (when the keys are still the ones it
 * ran against), every run belongs to the scorecard's release, pin and task set, no transcript shows a leak, and every
 * failed task links an issue. Build verdicts are not re-executed here; `regrade.mjs` does that by hand.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { AGENTS } from './agents/index.mjs'
import { gradeArchitecture } from './grade-architecture.mjs'
import { findLeaks, privateRepoNames } from './leaks.mjs'
import { PIN, scorecard } from './scorecard.mjs'

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

export function checkResults (dir, { evalRoot, currentTaskSet, privateRepos = privateRepoNames(evalRoot) }) {
  const problems = []
  const card = readJson(join(dir, 'scorecard.json'))
  const pinFile = join(evalRoot, 'pin.json')
  const pinCfg = existsSync(pinFile) ? readJson(pinFile) : PIN
  const agent = AGENTS[card.pin.agent]
  if (!agent) problems.push(`no adapter for agent ${card.pin.agent}`)
  const runsPerTask = card.pin?.runsPerTask
  const passOn = card.pin?.passOn
  const validCounts = Number.isInteger(runsPerTask) && runsPerTask > 0 && Number.isInteger(passOn) && passOn > 0 && passOn <= runsPerTask
  if (!validCounts) {
    problems.push(`scorecard has invalid runsPerTask=${runsPerTask}, passOn=${passOn}`)
  } else if (runsPerTask !== pinCfg.runsPerTask || passOn !== pinCfg.passOn) {
    problems.push(`scorecard used runsPerTask=${runsPerTask}, passOn=${passOn}; pin.json requires ${pinCfg.runsPerTask}/${pinCfg.passOn}`)
  }
  // Keys change after a release is scored; only results on today's task set can be re-graded against today's keys.
  const sameTasks = card.taskSet === currentTaskSet
  const tasksDir = join(evalRoot, 'tasks')
  const hasTasksDir = existsSync(tasksDir)

  const grades = {}
  const kinds = {}
  const taskMap = card.tasks || {}
  const taskEntries = Object.entries(taskMap)
  if (!taskEntries.length) problems.push('scorecard has no tasks')
  if (hasTasksDir && sameTasks) {
    const expectedTasks = readdirSync(tasksDir).filter((id) => existsSync(join(tasksDir, id, 'task.json'))).sort()
    for (const id of expectedTasks) {
      if (!Object.hasOwn(taskMap, id)) problems.push(`${id}: missing from scorecard for taskSet ${card.taskSet}`)
    }
  }
  for (const [id, t] of taskEntries) {
    const taskFile = join(tasksDir, id, 'task.json')
    if (existsSync(taskFile)) {
      const expectedKind = readJson(taskFile).kind
      if (t.kind !== expectedKind) problems.push(`${id}: kind ${t.kind}, task.json says ${expectedKind}`)
    } else if (hasTasksDir && sameTasks) {
      problems.push(`${id}: unknown task for taskSet ${card.taskSet}`)
    }
    kinds[id] = t.kind
    grades[id] = []
    for (let n = 1; n <= (validCounts ? runsPerTask : 0); n++) {
      const runDir = join(dir, 'runs', id, String(n))
      const at = `${id} run ${n}`
      if (!existsSync(join(runDir, 'grade.json'))) {
        problems.push(`${at}: no grade.json`)
        grades[id].push({ pass: false })
        continue
      }
      const grade = readJson(join(runDir, 'grade.json'))
      const meta = readJson(join(runDir, 'run.json'))
      grades[id].push(grade)

      if (meta.versions?.mdkCli !== card.release) problems.push(`${at}: CLI ${meta.versions?.mdkCli}, scorecard release ${card.release}`)
      if (meta.taskSet !== card.taskSet) problems.push(`${at}: task set ${meta.taskSet}, scorecard ${card.taskSet}`)
      if (meta.pin?.tier !== card.pin.tier || meta.pin?.agent !== card.pin.agent) {
        problems.push(`${at}: pin ${meta.pin?.tier}/${meta.pin?.agent}, scorecard ${card.pin.tier}/${card.pin.agent}`)
      }
      if (meta.pin?.model !== card.pin.model || meta.pin?.effort !== card.pin.effort) problems.push(`${at}: ran ${meta.pin?.model}/${meta.pin?.effort}, scorecard ${card.pin.model}/${card.pin.effort}`)
      if (meta.versions?.agent !== card.pin.agentVersion) problems.push(`${at}: agent ${meta.versions?.agent}, scorecard ${card.pin.agentVersion}`)

      if (agent && existsSync(join(runDir, 'transcript.jsonl.gz'))) {
        const transcript = gunzipSync(readFileSync(join(runDir, 'transcript.jsonl.gz'))).toString('utf8')
        // The developer's paths are unknown here; the generic patterns and the session checks still apply.
        const leaks = findLeaks(agent.summarize(transcript), {
          model: card.pin.model,
          agentVersion: card.pin.agentVersion,
          repoRoot: '\0repo',
          privateRepos,
          home: '\0home',
          workspace: '\0ws',
          transcript
        })
        if (leaks.length && grade.pass) problems.push(`${at}: passed, but its transcript shows ${leaks[0]}`)
      } else problems.push(`${at}: no transcript`)

      if (t.kind === 'architecture' && sameTasks) {
        const answerFile = join(runDir, 'answer.json')
        const keyFile = join(evalRoot, 'keys', id, 'key.json')
        let pass = false
        if (existsSync(keyFile)) {
          const key = readJson(keyFile)
          try { pass = existsSync(answerFile) && gradeArchitecture(readJson(answerFile), key).pass } catch {}
        } else {
          problems.push(`${at}: missing key.json`)
        }
        if (grade.pass && !pass) problems.push(`${at}: committed pass, but answer.json does not grade as one`)
      }
    }
  }

  if (!validCounts || !taskEntries.length) return problems
  const recomputed = scorecard({ ...card.pin, release: card.release, sandbox: card.sandbox, grades, kinds, taskSet: card.taskSet })
  const denom = (s) => Number(String(s || '').split('/')[1]) || 0
  const minArch = denom(pinCfg.gate?.rc?.architecture)
  const minBuild = denom(pinCfg.gate?.rc?.build)
  if (!sameTasks && (denom(recomputed.architecture) < minArch || denom(recomputed.build) < minBuild)) {
    problems.push(`scorecard has ${recomputed.architecture} architecture and ${recomputed.build} build; gate requires at least ${minArch} and ${minBuild} tasks`)
  }
  if (recomputed.architecture !== card.architecture || recomputed.build !== card.build) {
    problems.push(`scorecard says ${card.architecture} and ${card.build}; its runs give ${recomputed.architecture} and ${recomputed.build}`)
  }
  for (const [id, t] of Object.entries(recomputed.tasks)) {
    const c = card.tasks[id]
    if (c.pass !== t.pass || JSON.stringify(c.runs) !== JSON.stringify(t.runs)) problems.push(`${id}: scorecard does not match its runs`)
    if (!c.pass && !(c.issues || []).length) problems.push(`${id}: failed with no issue linked; triage it`)
  }
  return problems
}

export function resultDirs (evalRoot) {
  const root = join(evalRoot, 'results')
  return existsSync(root) ? readdirSync(root).map((m) => join(root, m)).filter((d) => existsSync(join(d, 'scorecard.json'))) : []
}
