/**
 * Workspaces for runs, grading and re-grading: an empty folder outside the repo holding the published CLI, the way a
 * partner starts. The CLI install is cached per version (or tarball) and copied, so 45 runs install it once.
 */

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

export const EVAL_ROOT = new URL('../', import.meta.url).pathname
export const WORK_ROOT = join(process.env.MDK_EVAL_TMP || tmpdir(), 'mdk-eval')
const EXACT_SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

export const run = (cmd, args, cwd, opts = {}) =>
  execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 << 20, ...opts })

export const mdk = (ws, args) => run(join(ws, 'node_modules', '.bin', 'mdk'), args, ws)

export function readTask (id) {
  return JSON.parse(readFileSync(join(EVAL_ROOT, 'tasks', id, 'task.json'), 'utf8'))
}

/** Resolves a CLI version, npm dist-tag, or `.tgz` path into a content/version-pinned cache key and npm install spec. */
export function cliCacheSpec (cli, resolveTag = (tag) => run('npm', ['view', `@tetherto/mdk-cli@${tag}`, 'version'], process.cwd()).trim()) {
  if (cli.endsWith('.tgz')) {
    const abs = resolve(cli)
    const hash = createHash('sha256').update(readFileSync(abs)).digest('hex').slice(0, 12)
    return { cacheKey: `${basename(abs, '.tgz')}-${hash}`, spec: abs }
  }
  const version = EXACT_SEMVER_RE.test(cli) ? cli : resolveTag(cli)
  return { cacheKey: version, spec: `@tetherto/mdk-cli@${version}` }
}

/** `cli` is a version, npm tag, or path to a packed `.tgz`. */
export function baseWorkspace (cli) {
  const { cacheKey, spec } = cliCacheSpec(cli)
  const base = join(WORK_ROOT, `base-${cacheKey}`)
  if (!existsSync(join(base, 'node_modules', '.bin', 'mdk'))) {
    rmSync(base, { recursive: true, force: true })
    mkdirSync(base, { recursive: true })
    writeFileSync(join(base, 'package.json'), `${JSON.stringify({ name: 'eval-workspace', private: true }, null, 2)}\n`)
    run('npm', ['install', '--no-audit', '--no-fund', spec], base)
  }
  return base
}

/** The task's starter project, unpacked once per archive content hash, for graders that compare against it. */
export function starterDir (task, evalRoot = EVAL_ROOT, workRoot = WORK_ROOT) {
  const archive = join(evalRoot, 'tasks', task.id, task.starter)
  const hash = createHash('sha256').update(readFileSync(archive)).digest('hex').slice(0, 12)
  const dir = join(workRoot, 'starters', `${basename(task.starter, '.tgz')}-${task.id}-${hash}`)
  if (!existsSync(join(dir, 'mdk.yaml'))) {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    run('tar', ['-xzf', archive, '-C', dir], dir)
  }
  return dir
}

/**
 * A new workspace from the cached base, plus the task's starter when it has one. Starters are tarballs so the
 * packages they hold are never tracked loose in the repo, where release and lockfile checks would take them for MDK's.
 * `modules: false` leaves the base's node_modules out, for a caller that reinstalls from a lockfile anyway.
 */
export function freshWorkspace (base, dest, task, { modules = true } = {}) {
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(join(dest, '..'), { recursive: true })
  const filter = modules ? undefined : (src) => !src.startsWith(join(base, 'node_modules'))
  cpSync(base, dest, { recursive: true, verbatimSymlinks: true, filter })
  if (task.starter) run('tar', ['-xzf', join(EVAL_ROOT, 'tasks', task.id, task.starter), '-C', dest], dest)
  return dest
}

/**
 * Keeps the run's outputs. An architecture answer is committed as plain `answer.json`, so CI re-grades it in
 * milliseconds. A build run's outputs, with the root manifest and lockfile and without node_modules, are packed
 * into `outputs.tgz` so no manifest is tracked loose in the repo.
 */
export function packOutputs (ws, task, runDir) {
  if (task.kind === 'architecture') {
    if (existsSync(join(ws, task.output))) cpSync(join(ws, task.output), join(runDir, 'answer.json'))
    return
  }
  const outs = [...new Set([task.output, 'mdk.yaml', 'package.json', 'package-lock.json'].flat())]
  const present = outs.filter((p) => existsSync(join(ws, p)))
  if (present.length) run('tar', ['-czf', join(runDir, 'outputs.tgz'), '--exclude=node_modules', '--exclude=.mdk', '-C', ws, ...present], ws)
}

/** Rebuilds a build run's workspace from its `outputs.tgz`: base CLI, starter, outputs, then the run's exact dependencies. */
export function restoreWorkspace (base, dest, task, archive) {
  freshWorkspace(base, dest, task, { modules: false })
  if (existsSync(archive)) run('tar', ['-xzf', archive, '-C', dest], dest)
  // Root first, then nested lockfile roots such as an app's ui-src/, which `mdk create app` installs on its own.
  const locks = run('find', ['.', '-name', 'package-lock.json', '-not', '-path', '*/node_modules/*'], dest)
    .split('\n').filter(Boolean).map((f) => join(dest, f, '..')).sort((a, b) => a.length - b.length)
  for (const dir of locks) run('npm', ['ci', '--no-audit', '--no-fund', '--prefer-offline'], dir)
  return dest
}
