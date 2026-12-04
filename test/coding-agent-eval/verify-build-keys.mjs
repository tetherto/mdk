#!/usr/bin/env node
/**
 * Proves a build task's grader: in a workspace built from the published CLI, its reference solution must pass and its
 * broken solution must fail. Needs npm and network, so it runs by hand, not in CI.
 *
 *   node test/coding-agent-eval/verify-build-keys.mjs build-1-kestrel-worker [--cli 0.13.1]
 *
 * `keys/<task>/scaffold.json` says how the workspace is prepared before the solution is copied in:
 * `{ "keyStarter": "<dir in keys/<task>>", "mdk": [[...args]], "overlayTo": "<path>", "after": [[...args]] }`:
 * `keyStarter` is copied in for the reference's author (the task's own starter always is), `mdk` runs before the
 * solution is copied in, `after` once it is, as its author would. In `after`, `["@remove-role", "<role>"]` drops
 * that role from spec.rbac and `["@npm", "<dir>", "<script>"]` runs an npm script.
 */

import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { gradeRun } from './lib/grade.mjs'
import { EVAL_ROOT as root, WORK_ROOT, baseWorkspace, freshWorkspace, mdk, readTask, run } from './lib/workspace.mjs'

const [taskId, ...rest] = process.argv.slice(2)
const cli = rest.includes('--cli') ? rest[rest.indexOf('--cli') + 1] : 'latest'
if (!taskId) {
  console.error('usage: verify-build-keys.mjs <task-id> [--cli <version>]')
  process.exit(2)
}

const keyDir = join(root, 'keys', taskId)
const scaffold = JSON.parse(readFileSync(join(keyDir, 'scaffold.json'), 'utf8'))
const task = readTask(taskId)
const base = baseWorkspace(cli)

// What `mdk validate` tells an author to do after changing a local app's permissions: drop its role, then
// `mdk rbac init` writes it again from mdk-app.yaml.
function removeRole (ws, role) {
  const yaml = createRequire(join(ws, 'package.json'))('yaml')
  const file = join(ws, 'mdk.yaml')
  const doc = yaml.parse(readFileSync(file, 'utf8'))
  doc.spec.rbac.roles = doc.spec.rbac.roles.filter((r) => r.name !== role)
  doc.spec.rbac.bindings = doc.spec.rbac.bindings.filter((b) => b.role !== role)
  writeFileSync(file, yaml.stringify(doc))
}

let ok = true
for (const variant of ['reference', 'broken']) {
  // The same workspace a real run starts from, then what the reference's author did to it.
  const ws = freshWorkspace(base, join(WORK_ROOT, 'verify', `${taskId}-${variant}`), task)
  if (scaffold.keyStarter) cpSync(join(keyDir, scaffold.keyStarter), ws, { recursive: true })
  for (const args of scaffold.mdk) mdk(ws, args)
  cpSync(join(keyDir, 'reference'), join(ws, scaffold.overlayTo), { recursive: true })
  if (variant === 'broken') {
    cpSync(join(keyDir, 'broken'), join(ws, scaffold.overlayTo), { recursive: true, filter: (src) => !src.endsWith('README.json') })
  }
  for (const args of scaffold.after || []) {
    if (args[0] === '@remove-role') removeRole(ws, args[1])
    else if (args[0] === '@npm') run('npm', ['run', '--silent', args[2]], join(ws, args[1]))
    else mdk(ws, args)
  }

  const result = await gradeRun(task, ws)
  const expected = variant === 'reference'
  const good = result.pass === expected
  ok &&= good
  console.log(`${good ? 'ok  ' : 'FAIL'} ${taskId} ${variant}: ${result.pass ? 'passes' : 'fails'} (expected to ${expected ? 'pass' : 'fail'})`)
  for (const f of result.failures) console.log(`       - ${f}`)
}
process.exit(ok ? 0 : 1)
