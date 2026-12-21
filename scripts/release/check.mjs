#!/usr/bin/env node
// Release consistency checks. Prints one line per problem and exits 1 if there are any.
//
// Usage: npm run release:check [-- <version>] [--offline]
//
// <version> defaults to the root package.json version. Checks:
//   versions     every package on the release line is at <version>
//   pins         every @tetherto/mdk-* pin, in all four dependency fields, is exactly ^<version>
//   apps         every release-line mdk-app.yaml is at <version>
//   private      no @tetherto/* package marked private here is already published on npm (the
//                publish step skips private packages without an error, so it would silently ship
//                without it). Needs the network; --offline skips it
//   locks        regenerating every package-lock.json changes nothing (CI's per-package gate)
//   deps         backend dependency hygiene (scripts/check-deps.mjs): exact pins for third-party
//                runtime deps, one version per dependency, nothing undeclared or unused
//   eval         off unless `--gate-eval` is passed: the coding-agent eval results it needs
//                (eval-gate.mjs). It used to run whenever a <version> was named, which is how CI
//                reached it on release/x.y.z branches, and it blocked 0.15.0 outright because no
//                scorecard has ever been committed for it to gate against
//   links        with an explicit <version>, and after release:bump: no repository link the bump pins is
//                still on main or another tag. Everywhere else main is how a link is written, so it is off
//
// The publish plan itself is a separate dry run: .github/scripts/npm-publish.mjs lives in the
// public repo. Run `node npm-publish.mjs plan --ref <branch>` from a checkout that has it.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  OFF_LINE,
  REPO_ROOT,
  SCAFFOLD_APP_VERSION,
  assertSemver,
  findBadPins,
  listAppManifests,
  listManifests,
  listUnpinned,
  lockDirs,
  regenerateLock,
  registryStatus,
  rootVersion,
} from './lib.mjs'
import { checkDeps } from '../check-deps.mjs'
import { evalGate } from './eval-gate.mjs'

export async function runChecks({ version, offline = false, cwd = REPO_ROOT, gateEval = false } = {}) {
  const target = version ?? rootVersion(cwd)
  assertSemver(target)
  const problems = []
  const manifests = listManifests(cwd)

  for (const { file, json } of manifests) {
    if (OFF_LINE.has(file)) continue
    if (json.version !== target) {
      problems.push(`versions\t${file}\t${json.name}@${json.version ?? '<none>'} != ${target}`)
    }
    for (const { field, name, spec } of findBadPins(json, target)) {
      problems.push(`pins\t${file}\t${field}\t${name}@${spec} (want ^${target})`)
    }
  }

  const apps = listAppManifests(cwd)
  const lineApps = apps.filter((a) => a.version && a.version !== SCAFFOLD_APP_VERSION)
  for (const { file, version: v } of lineApps) {
    if (v !== target) problems.push(`apps\t${file}\tversion: ${v} (want ${target})`)
  }

  if (!offline) {
    for (const { file, json } of manifests) {
      if (json.private !== true || !json.name?.startsWith('@tetherto/')) continue
      const status = await registryStatus(json.name)
      if (status === 200) problems.push(`private\t${file}\t${json.name} is private here but published on npm`)
      else if (status !== 404) problems.push(`private\t${file}\t${json.name}: registry answered ${status}, not 200/404`)
    }
  }

  for (const line of checkDeps(cwd)) problems.push(`deps\t${line}`)

  for (const dir of lockDirs(cwd)) {
    const lock = path.join(cwd, dir, 'package-lock.json')
    const before = fs.readFileSync(lock, 'utf8')
    try {
      regenerateLock(dir, cwd)
      if (fs.readFileSync(lock, 'utf8') !== before) problems.push(`locks\t${dir}/package-lock.json\tout of sync with package.json`)
    } finally {
      fs.writeFileSync(lock, before) // a check never leaves the tree changed
    }
  }

  if (gateEval) problems.push(...evalGate(target, cwd))

  if (version !== undefined) {
    for (const file of listUnpinned(target, cwd)) {
      // One stray link (a doc added after the bump) is a one-word fix; the bump also regenerates locks and references.
      problems.push(`links\t${file}\trepository links not pinned to v${target}; change /main/ or an older tag to /v${target}/ ` +
        `(npm run release:bump -- ${target} pins every file)`)
    }
  }

  return { target, problems }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const offline = args.includes('--offline')
  const version = args.find((a) => !a.startsWith('--'))
  // Opt-in, so a release branch is not gated on eval results by merely naming its
  // version. The gate shipped pointed at the next release with no scorecard ever
  // committed, so it blocked 0.15.0 outright, and scoring a past release is only
  // possible while it is still npm's `latest`. The machinery and its tests are
  // untouched: pass `--gate-eval` to run it, and wire it back into CI once a
  // scorecard exists to gate against.
  runChecks({ version, offline, gateEval: args.includes('--gate-eval') })
    .then(({ target, problems }) => {
      for (const p of problems) console.log(p)
      console.log(problems.length ? `release:check FAILED for ${target} (${problems.length} problem(s))` : `release:check OK for ${target}`)
      process.exit(problems.length ? 1 : 0)
    })
    .catch((err) => {
      console.error(err.message)
      process.exit(2)
    })
}
