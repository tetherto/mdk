#!/usr/bin/env node
// Read-only machine check before the mdk CLI is installed or a stack starts. Prints JSON and changes nothing.
// Once the CLI is installed, `mdk status` runs the authoritative environment checks; this covers the gap before it.
//
//   node preflight.mjs [--dir <project>] [--offline]
//
// Exit 0 when every required check passes, 1 when one fails. PM2 is reported but never fails the run: only a
// background start needs it.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const CLI_PACKAGE = '@tetherto/mdk-cli'
const TIMEOUT_MS = 5000
const NETWORK_TIMEOUT_MS = 20000
// Reached with the tools `mdk add` uses, so the registry and any proxy set for npm or Git count. The GitHub probe
// reads MDK's own public repository.
const NETWORK = [
  { name: 'npm registry', cmd: 'npm', args: ['ping'], fix: 'Allow outbound HTTPS to the registry npm uses (`npm config get registry`)' },
  {
    name: 'GitHub',
    cmd: 'git',
    args: ['ls-remote', '--exit-code', 'https://github.com/tetherto/mdk', 'HEAD'],
    fix: 'Allow outbound HTTPS to github.com, or set Git\'s proxy (`git config --global http.proxy`)'
  }
]

const args = process.argv.slice(2)
let dir = '.'
let offline = false
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--dir' && args[i + 1] !== undefined) dir = args[++i]
  else if (args[i] === '--offline') offline = true
  else {
    process.stderr.write(`bad argument: ${args[i]}\nusage: node preflight.mjs [--dir <project>] [--offline]\n`)
    process.exit(2)
  }
}

/** Nearest existing directory at or above `--dir` so `npm` reads project `.npmrc` without failing on new paths. */
function existingDir (target) {
  let cur = path.resolve(target)
  while (true) {
    try {
      if (fs.statSync(cur).isDirectory()) return cur
    } catch {}
    const parent = path.dirname(cur)
    if (parent === cur) return process.cwd()
    cur = parent
  }
}

const projectCwd = existingDir(dir)

/** Runs a command in the target project directory and returns its trimmed stdout, or null when missing or failed. */
function probe (cmd, cmdArgs, timeout = TIMEOUT_MS) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' } // A Git credential prompt would hang the script.
  const r = spawnSync(cmd, cmdArgs, { cwd: projectCwd, encoding: 'utf8', timeout, env, shell: process.platform === 'win32' })
  if (r.error || r.status !== 0) return null
  return r.stdout.trim()
}

/**
 * Whether `version` meets every plain comparator of a range such as `>=11 <12` (the form the CLI's engines use), or
 * null for any other form (`^24`, `>=22 || >=24`): unknown, so the check passes rather than fail every machine.
 */
function satisfies (version, range) {
  const comparators = range.split(/\s+/).filter(Boolean)
  if (!comparators.every((c) => /^(?:[<>]=?|=)?v?\d+(?:\.\d+){0,2}$/.test(c))) return null
  const num = (v) => [0, 1, 2].map((i) => parseInt(String(v).replace(/^v/, '').split('.')[i] ?? '', 10) || 0)
  const have = num(version)
  return comparators.every((comparator) => {
    const [, op = '=', want = ''] = /^([<>]=?|=)?v?(.*)$/.exec(comparator)
    const need = num(want)
    const d = have.map((n, i) => n - need[i]).find((x) => x !== 0) ?? 0
    return { '>=': d >= 0, '>': d > 0, '<=': d <= 0, '<': d < 0, '=': d === 0 }[op] ?? false
  })
}

/** The CLI's `engines`: from the installed global CLI, else from the registry, else null. */
function cliEngines () {
  const root = probe('npm', ['root', '-g'])
  if (root) {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, ...CLI_PACKAGE.split('/'), 'package.json'), 'utf8')).engines ?? null
    } catch {}
  }
  if (offline) return null
  const viewed = probe('npm', ['view', CLI_PACKAGE, 'engines', '--json'], NETWORK_TIMEOUT_MS)
  try { return viewed ? JSON.parse(viewed) : null } catch { return null }
}

/**
 * The Gateway port `mdk.yaml` declares under `spec.gateway`, or null. A line scan, not a YAML parser: this script ships
 * without dependencies, and `mdk status` validates the whole file once the CLI is installed.
 */
function gatewayPort (yaml) {
  const lines = yaml.split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l))
  const indent = (l) => l.search(/\S/)
  // The line of `key:` among the direct children of line `parent` (-1 for the top level), or -1. Direct children
  // only, so a `port:` nested in `spec.gateway.config` or a `gateway:` under an App's config is never read.
  const child = (parent, key) => {
    const base = parent === -1 ? -1 : indent(lines[parent])
    let depth = null
    for (let i = parent + 1; i < lines.length && indent(lines[i]) > base; i++) {
      depth ??= indent(lines[i])
      if (indent(lines[i]) === depth && lines[i].trimStart().startsWith(`${key}:`)) return i
    }
    return -1
  }
  const spec = child(-1, 'spec')
  const gateway = spec === -1 ? -1 : child(spec, 'gateway')
  if (gateway === -1) return null
  const flow = /^\s*gateway:\s*\{(.*)\}/.exec(lines[gateway])
  const port = flow
    ? /(?:^|,)\s*port:\s*["']?(\d+)["']?\s*(?:,|$)/.exec(flow[1])
    : /^\s*port:\s*["']?(\d+)["']?\s*(#.*)?$/.exec(lines[child(gateway, 'port')] ?? '')
  return port ? Number(port[1]) : null
}

/**
 * PM2's version, read from the package.json beside the `pm2` on the PATH as `mdk status` does, or null when there is
 * none. Never `pm2 --version`: any pm2 command starts the PM2 daemon, and this script changes nothing.
 */
function pm2Version () {
  const names = process.platform === 'win32' ? ['pm2.cmd', 'pm2.exe', 'pm2'] : ['pm2']
  for (const binDir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      const bin = path.join(binDir, name)
      try {
        if (!fs.statSync(bin).isFile()) continue
      } catch {
        continue
      }
      const manifests = [path.join(binDir, 'node_modules', 'pm2', 'package.json')]
      try {
        manifests.unshift(path.join(path.dirname(fs.realpathSync(bin)), '..', 'package.json'))
      } catch {}
      for (const file of manifests) {
        try {
          const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
          if (manifest.name === 'pm2' && typeof manifest.version === 'string') return manifest.version
        } catch {}
      }
      return 'installed, version unknown'
    }
  }
  return null
}

/** Whether something accepts TCP connections on 127.0.0.1:`port`. */
function portInUse (port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    const done = (used) => { socket.destroy(); resolve(used) }
    socket.setTimeout(1000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

const checks = []
const add = (check) => checks.push({ required: true, ...check })

const engines = cliEngines()
add({
  name: 'node',
  found: process.version,
  wanted: engines?.node ?? null,
  ok: engines?.node ? satisfies(process.version, engines.node) !== false : true,
  fix: `Install a Node.js release that satisfies ${engines?.node ?? 'the CLI\'s engines.node'}; the environment reference lists it`
})

const npmVersion = probe('npm', ['--version'])
add({
  name: 'npm',
  found: npmVersion,
  wanted: engines?.npm ?? null,
  ok: npmVersion !== null && (engines?.npm ? satisfies(npmVersion, engines.npm) !== false : true),
  fix: `Install npm ${engines?.npm ?? 'in the CLI\'s engines.npm range'}, for example \`npm install -g npm@11\``
})

const gitVersion = probe('git', ['--version'])
add({ name: 'git', found: gitVersion, ok: gitVersion !== null, fix: 'Install Git; `mdk add` fetches GitHub sources with it' })

const pm2 = pm2Version()
add({
  name: 'pm2',
  required: false,
  found: pm2,
  ok: pm2 !== null,
  fix: 'Only `mdk run --detach` and `mdk restart` need it. Ask, then `npm install -g pm2`'
})

const mdkVersion = probe('mdk', ['--version'])
add({
  name: 'mdk',
  required: false,
  found: mdkVersion,
  ok: mdkVersion !== null,
  fix: `Not installed: \`npm install -g ${CLI_PACKAGE}\`. Once it is, \`mdk status\` runs the full environment checks`
})

if (!offline) {
  for (const { name, cmd, args: cmdArgs, fix } of NETWORK) {
    const ok = probe(cmd, cmdArgs, NETWORK_TIMEOUT_MS) !== null
    add({ name: `network: ${name}`, found: ok ? 'reachable' : 'unreachable', ok, fix })
  }
}

const specPath = path.resolve(dir, 'mdk.yaml')
if (fs.existsSync(specPath)) {
  const port = gatewayPort(fs.readFileSync(specPath, 'utf8'))
  if (port) {
    const used = await portInUse(port)
    add({
      name: `port ${port} (Gateway)`,
      required: false,
      found: used ? 'in use' : 'free',
      ok: !used,
      fix: 'Run `mdk status`: if this stack holds the port, it is already running. Otherwise free the port or change ' +
        '`spec.gateway.port`, after asking'
    })
  }
}

const ok = checks.every((c) => c.ok || !c.required)
process.stdout.write(`${JSON.stringify({ ok, platform: process.platform, project: path.resolve(dir), checks }, null, 2)}\n`)
process.exitCode = ok ? 0 : 1
