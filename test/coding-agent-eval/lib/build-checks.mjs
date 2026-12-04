/**
 * Helpers every build-task grader shares: run the published `mdk validate` on the agent's workspace, and load a Worker
 * through the workspace's own `@tetherto/mdk-worker`, the runtime that ships with the release under test.
 */

import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function makeReport () {
  const failures = []
  return {
    failures,
    check (ok, label, detail) {
      if (!ok) failures.push(detail === undefined ? label : `${label}: ${detail}`)
    },
    result: () => ({ pass: failures.length === 0, failures })
  }
}

/** Runs `mdk <args> --json` from the workspace and returns the parsed `{ ok, errors, warnings }`. */
export function mdkJson (workspace, args, timeoutMs = 120_000) {
  const bin = join(workspace, 'node_modules', '.bin', 'mdk')
  return new Promise((resolve) => {
    execFile(bin, [...args, '--json'], { cwd: workspace, timeout: timeoutMs, maxBuffer: 16 << 20 }, (error, stdout, stderr) => {
      try {
        resolve(JSON.parse(stdout))
      } catch {
        resolve({ ok: false, errors: [`mdk ${args.join(' ')} gave no JSON: ${(error && error.message) || stderr}`] })
      }
    })
  })
}

export async function validateWorker (report, workspace, workerPath, extraArgs = [], label = 'mdk validate worker --strict') {
  const out = await mdkJson(workspace, ['validate', 'worker', '--path', workerPath, ...extraArgs])
  report.check(out.ok === true, label, (out.errors || []).join('; '))
  return out
}

/** One Worker instance per device, built the way the runtime and the smoke pass build it. */
export function workerInstance (workspace, workerDir, device) {
  const req = createRequire(join(workspace, workerDir, 'package.json'))
  const runtime = req('@tetherto/mdk-worker')
  const { entries, dir } = runtime.loadContract(join(workspace, workerDir))
  return runtime.createInstance({
    dir,
    entries,
    device: {
      id: device.id || 'grader-0',
      opts: Object.freeze({ ...device.opts }),
      env: Object.freeze({ ...(device.env || {}) }),
      config: Object.freeze({ ...(device.config || {}) }),
      workerId: 'grader',
      logger: () => {}
    }
  })
}

/** Settles `fn()` within `ms`: `{ value }`, `{ error }` with the rejection's message, or `{ timeout: true }`. */
export function settle (fn, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ timeout: true }), ms)
    Promise.resolve().then(fn).then(
      (value) => { clearTimeout(timer); resolve({ value }) },
      (err) => { clearTimeout(timer); resolve({ error: String((err && err.message) || err) }) }
    )
  })
}

export const isErr = (outcome, code) =>
  outcome.error !== undefined && (code ? outcome.error.includes(code) : /(^|: )ERR_[A-Z0-9_]+/.test(outcome.error))

export const near = (a, b, tolerance = 0.005) => typeof a === 'number' && Math.abs(a - b) <= Math.abs(b) * tolerance

/**
 * Boots the workspace's stack with `mdk run`, signs a grader admin in through its Gateway (the port its mdk.yaml
 * sets), and hands `fn` a `get(path)` that calls the Gateway with that token. Stops the whole stack afterwards, and
 * waits for it to exit so the next grade finds its ports free.
 */
export async function withStack (workspace, fn) {
  const bin = join(workspace, 'node_modules', '.bin', 'mdk')
  const gateway = `http://localhost:${readYaml(workspace, 'mdk.yaml').spec.gateway?.port ?? 3847}`
  const exec = (args, input) => new Promise((resolve) => {
    const child = spawn(bin, args, { cwd: workspace })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    child.on('close', (code) => resolve({ code, out }))
    if (input !== undefined) child.stdin.end(input)
  })

  const init = await exec(['rbac', 'init'])
  if (init.code !== 0) return { error: `mdk rbac init failed: ${init.out.slice(-500)}` }

  const stack = spawn(bin, ['run'], { cwd: workspace, detached: true })
  const exited = new Promise((resolve) => stack.on('exit', resolve))
  let log = ''
  stack.stdout.on('data', (d) => { log += d })
  stack.stderr.on('data', (d) => { log += d })

  try {
    const ready = await new Promise((resolve) => {
      const started = Date.now()
      const poll = setInterval(() => {
        if (/gateway listening/.test(log)) { clearInterval(poll); resolve(true) }
        if (stack.exitCode !== null || Date.now() - started > 180_000) { clearInterval(poll); resolve(false) }
      }, 500)
    })
    if (!ready) return { error: `mdk run did not reach a listening gateway: ${log.slice(-800)}` }

    // A real credential on a live gateway, short-lived though it is: minted from
    // the CSPRNG, not Math.random, which is seeded predictably enough to guess.
    const password = 'grader-password-' + randomBytes(18).toString('base64url')
    const user = `grader-${Date.now()}@eval.invalid`
    const add = await exec(['user', 'add', user, '--admin', '--password-stdin'], password + '\n')
    if (add.code !== 0) return { error: `mdk user add failed: ${add.out.slice(-500)}` }
    const login = await fetch(`${gateway}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: user, password })
    }).then((r) => r.json())
    if (!login.accessToken) return { error: `login failed: ${JSON.stringify(login)}` }

    const get = async (path) => {
      const res = await fetch(gateway + path, { headers: { authorization: `Bearer ${login.accessToken}` }, signal: AbortSignal.timeout(30_000) })
      const text = await res.text()
      let body
      try { body = JSON.parse(text) } catch { body = text }
      return { status: res.status, body }
    }
    return { value: await fn({ get }) }
  } finally {
    try { process.kill(-stack.pid, 'SIGTERM') } catch {}
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 15_000))])
  }
}

/** Parses `dir/file` with the `yaml` package the CLI ships, resolved from a workspace that has it installed. */
export function readYaml (dir, file, workspace = dir) {
  const req = createRequire(join(workspace, 'package.json'))
  return req('yaml').parse(readFileSync(join(dir, file), 'utf8'))
}

/** Fails when the agent changed a starter file the brief told it to leave alone. */
export function checkUnchanged (report, workspace, starterDir, paths) {
  for (const rel of paths) {
    const want = readFileSync(join(starterDir, rel), 'utf8')
    let got
    try { got = readFileSync(join(workspace, rel), 'utf8') } catch { got = null }
    report.check(got === want, `${rel} is unchanged from the starter`)
  }
}

/** A grant wider than reads: a wildcard resource or verb, or any write. */
export function widePermissions (permissions) {
  return (permissions || []).filter((p) =>
    (p.resources || []).includes('*') || (p.verbs || []).some((v) => v === '*' || !['get', 'list', 'read'].includes(v)))
}
