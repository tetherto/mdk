#!/usr/bin/env node
// Derives an MDK App's `permissions` (mdk-app.yaml) from the Kernel calls its
// plugin code makes, and checks or writes the manifest against them.
//
//   node derive-permissions.mjs [app-dir] [--json] [--check] [--write]
//
// It scans the plugin's JavaScript/TypeScript for calls of the Kernel client
// methods below (`mdkClient.listWorkers(...)`, `req.mdk.sendCommand(...)`,
// ...), maps each to the Kernel action it sends and the resource + verb
// spec.rbac evaluates it as, and merges them into the smallest rule set that
// allows every call. Scoping by resourceNames (family/brand/worker/device) is
// the author's decision and is left out: the rules name every instance.
//
// Exit codes: 0 derived (or --check passed, or --write done), 1 --check found
// calls the manifest does not allow (with --strict, also access no call needs),
// 2 bad input (no plugin, no manifest, a malformed rule, no YAML parser).
// --check with --write reports the manifest as it was.
//
// Calls are found by name on any receiver (`x.sendCommand(`), so a method the
// code destructures off the client (`const { sendCommand } = client`) is not
// seen, and an unrelated object's `getStatus()` is: the evidence lists every
// site, for the author to read.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// Client method -> the Kernel action it sends -> what spec.rbac evaluates it as.
// Mirrors KERNEL_ACTIONS in @tetherto/mdk-rbac (backend/core/rbac/lib/vocabulary.js)
// and the methods of @tetherto/mdk-client; the suite's tests hold the two together.
export const METHODS = Object.freeze({
  listWorkers: { action: 'worker.list', resource: 'workers', verb: 'list', name: null },
  terminateWorker: { action: 'worker.terminate', resource: 'workers', verb: 'delete', name: 'worker' },
  getCapabilities: { action: 'device.capabilities', resource: 'devices', verb: 'read', name: 'device' },
  queryDevices: { action: 'device.query', resource: 'devices', verb: 'read', name: 'each' },
  pullTelemetry: { action: 'telemetry.pull', resource: 'devices', verb: 'read', name: 'device' },
  pullSnapshot: { action: 'telemetry.pull', resource: 'devices', verb: 'read', name: 'device' },
  pullAggregate: { action: 'telemetry.pull', resource: 'devices', verb: 'read', name: 'device' },
  pullWorkerQuery: { action: 'telemetry.pull', resource: 'devices', verb: 'read', name: 'device' },
  pullState: { action: 'state.pull', resource: 'devices', verb: 'read', name: 'device' },
  getCommandStatus: { action: 'command.status', resource: 'devices', verb: 'read', name: 'command' },
  getCommandStatusBatch: { action: 'command.status-batch', resource: 'devices', verb: 'read', name: 'command' },
  sendCommand: { action: 'command.request', resource: 'devices', verb: 'write', name: 'device' },
  sendCommandBatch: { action: 'command.request-batch', resource: 'devices', verb: 'write', name: 'device' },
  getCommandLog: { action: 'command.log', resource: 'commands', verb: 'read', name: null },
  getAction: { action: 'action.get', resource: 'actions', verb: 'read', name: null },
  getActionsBatch: { action: 'action.get-batch', resource: 'actions', verb: 'read', name: null },
  queryActions: { action: 'action.query', resource: 'actions', verb: 'read', name: null },
  pushAction: { action: 'action.push', resource: 'actions', verb: 'write', name: null },
  pushActionsBatch: { action: 'action.push-batch', resource: 'actions', verb: 'write', name: null },
  voteAction: { action: 'action.vote', resource: 'actions', verb: 'vote', name: null },
  cancelActionsBatch: { action: 'action.cancel-batch', resource: 'actions', verb: 'write', name: null },
  getRbac: { action: 'rbac.get', resource: 'policy', verb: 'read', name: null },
  applyRbac: { action: 'rbac.apply', resource: 'policy', verb: 'write', name: null },
  listUsers: { action: 'identity.user.list', resource: 'identities', verb: 'read', name: null },
  upsertUser: { action: 'identity.user.upsert', resource: 'identities', verb: 'write', name: null },
  deleteUser: { action: 'identity.user.delete', resource: 'identities', verb: 'write', name: null },
  listServiceAccounts: { action: 'identity.sa.list', resource: 'identities', verb: 'read', name: null },
  upsertServiceAccount: { action: 'identity.sa.upsert', resource: 'identities', verb: 'write', name: null },
  deleteServiceAccount: { action: 'identity.sa.delete', resource: 'identities', verb: 'write', name: null },
  rotateSigningKey: { action: 'identity.keys.rotate', resource: 'identities', verb: 'write', name: null }
})

// Pushes the Kernel also checks devices: write for, on every device the action resolves to.
export const PUSHES = Object.freeze(['pushAction', 'pushActionsBatch'])

// Client helpers that reach the Kernel through listWorkers (worker.list). `key`
// ones read a worker's RPC key, which worker.list returns only with workers: read.
export const HELPERS = Object.freeze({
  getStatus: { via: 'listWorkers' },
  waitForWorkers: { via: 'listWorkers' },
  waitForDevice: { via: 'listWorkers' },
  getWorkerKey: { via: 'listWorkers', key: true }
})

// The verbs each Kernel resource takes (KERNEL_RESOURCES in @tetherto/mdk-rbac); a `*` expands over these.
export const RESOURCE_VERBS = Object.freeze({
  devices: ['read', 'write'],
  workers: ['list', 'read', 'delete'],
  commands: ['read'],
  actions: ['read', 'write', 'vote', 'delegate'],
  policy: ['read', 'write'],
  identities: ['read', 'write']
})
// Method classifications shared with mdk-app-security/scripts/scan-app.mjs so
// read/write and admin rules live alongside the canonical method table.
export const READ_VERBS = Object.freeze(['read', 'list'])
export const ADMIN_RESOURCES = Object.freeze(['policy', 'identities'])
export const isWriteMethod = (spec) => !READ_VERBS.includes(spec.verb)
export const isAdminMethod = (spec) => ADMIN_RESOURCES.includes(spec.resource) || (spec.resource === 'workers' && spec.verb === 'delete')
const VERB_ORDER = ['list', 'read', 'write', 'delete', 'vote', 'delegate']
const RESOURCE_ORDER = Object.keys(RESOURCE_VERBS)
const SOURCE_EXT = new Set(['.js', '.cjs', '.mjs', '.ts', '.mts', '.cts'])
const SKIP_DIRS = new Set(['node_modules', 'ui', 'ui-src', 'dist', 'test', 'tests', '__tests__', '.git'])

function usage (msg) {
  if (msg) console.error(`derive-permissions: ${msg}`)
  console.error('usage: node derive-permissions.mjs [app-dir] [--json] [--check] [--write]')
  process.exit(2)
}

/** The directory holding the route table, as the app runtime finds it: plugin/ first, then the package root. */
export function pluginDir (appDir) {
  for (const candidate of [path.join(appDir, 'plugin'), appDir]) {
    if (fs.existsSync(path.join(candidate, 'mdk-plugin.json'))) return candidate
  }
  return null
}

function * sourceFiles (dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield * sourceFiles(path.join(dir, entry.name))
    } else if (SOURCE_EXT.has(path.extname(entry.name)) && !/\.(test|spec)\.[cm]?[jt]s$/.test(entry.name)) {
      yield path.join(dir, entry.name)
    }
  }
}

const CALL = new RegExp(`\\.(${[...Object.keys(METHODS), ...Object.keys(HELPERS), 'withActor'].join('|')})\\s*\\(`, 'g')
// The action name anywhere in the plugin, so a push that takes it from a constant or a batch entry counts too.
const REGISTER = /(['"`])registerThing\1/

/**
 * The source without its comments, line structure kept so positions survive:
 * block comments become blank lines, and a `//` not preceded by `:` (a URL in a
 * string) drops the rest of its line.
 */
export function stripComments (source) {
  const noBlocks = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
  return noBlocks.split('\n').map((line) => line.replace(/(^|[^:\\])\/\/.*$/, '$1'))
}

/** The spec a method is evaluated as, through its helper when it is one. */
function specOf (method) {
  return METHODS[method] || (HELPERS[method] ? METHODS[HELPERS[method].via] : null)
}

/** Every Kernel client call in the plugin's sources, with where it is, and the plugin root. */
export function scan (appDir) {
  const root = pluginDir(appDir)
  if (!root) return null
  const calls = []
  for (const file of sourceFiles(root)) {
    stripComments(fs.readFileSync(file, 'utf8')).forEach((code, i) => {
      for (const m of code.matchAll(CALL)) {
        calls.push({ method: m[1], file: path.relative(appDir, file), line: i + 1 })
      }
      if (REGISTER.test(code)) calls.push({ method: 'registerThing', file: path.relative(appDir, file), line: i + 1 })
    })
  }
  return { root, calls }
}

/** The smallest rules allowing every call: one per resource, verbs merged. */
export function derive (calls) {
  const byResource = new Map()
  const actor = calls.some((c) => c.method === 'withActor')
  const add = (resource, verb) => {
    if (!byResource.has(resource)) byResource.set(resource, new Set())
    byResource.get(resource).add(verb)
  }
  for (const call of calls) {
    let method = call.method
    if (method === 'withActor' || method === 'registerThing') continue
    if (HELPERS[method]) {
      if (HELPERS[method].key) add('workers', 'read')
      method = HELPERS[method].via
    }
    const { resource, verb } = METHODS[method]
    add(resource, verb)
    if (PUSHES.includes(method)) add('devices', 'write')
  }
  const pushes = calls.some((c) => PUSHES.includes(c.method))
  const provisioning = pushes && calls.some((c) => c.method === 'registerThing')
  const rules = [...byResource.entries()]
    .sort((a, b) => RESOURCE_ORDER.indexOf(a[0]) - RESOURCE_ORDER.indexOf(b[0]))
    .map(([resource, verbs]) => ({
      resources: [resource],
      verbs: [...verbs].sort((a, b) => VERB_ORDER.indexOf(a) - VERB_ORDER.indexOf(b))
    }))
  return { rules, actor, pushes, provisioning }
}

/** The index of the first rule that is not `{ resources: string[], verbs: string[] }`, or -1. */
export function malformedRule (rules) {
  const strings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string')
  return rules.findIndex((r) => !r || typeof r !== 'object' || !strings(r.resources) || !strings(r.verbs))
}

// Verbs that Gateway routes use too. The Kernel evaluator (@tetherto/mdk-rbac)
// lets a rule reach a Kernel resource through one of these (`workers: list`,
// `workers: delete`) only when the rule names that resource exactly or grants
// verbs ["*"]; a wildcard written for routes does not reach it.
const GATEWAY_VERBS = new Set(['get', 'list', 'create', 'update', 'delete'])

function globMatches (pattern, value) {
  if (pattern === '*') return true
  if (!pattern.includes('*')) return pattern === value
  const parts = pattern.split('*')
  const head = parts[0]
  const tail = parts[parts.length - 1]
  if (value.length < head.length + tail.length || !value.startsWith(head) || !value.endsWith(tail)) return false
  let at = head.length
  const end = value.length - tail.length
  for (const part of parts.slice(1, -1)) {
    const found = value.indexOf(part, at)
    if (found === -1 || found + part.length > end) return false
    at = found + part.length
  }
  return true
}

/**
 * Every resource:verb pair a rule set allows, as the Kernel evaluates it: a
 * resource pattern expanded over the Kernel resources it matches, `*` verbs
 * over the verbs each resource takes, and a Gateway-named verb reaching a
 * Kernel resource only through a rule that names that resource exactly.
 */
function allowed (rules) {
  const pairs = new Set()
  for (const rule of rules) {
    const verbAny = rule.verbs.includes('*')
    for (const resource of RESOURCE_ORDER) {
      if (!rule.resources.some((p) => globMatches(p, resource))) continue
      const literal = rule.resources.includes(resource)
      const verbs = verbAny ? RESOURCE_VERBS[resource] : rule.verbs.filter((v) => RESOURCE_VERBS[resource].includes(v))
      for (const verb of verbs) {
        if (!verbAny && !literal && GATEWAY_VERBS.has(verb)) continue
        pairs.add(`${resource}:${verb}`)
      }
    }
  }
  return pairs
}

/** Derived pairs the manifest does not allow (refused at runtime), and allowed pairs no call needs. */
export function compare (derived, declared) {
  const need = allowed(derived)
  const have = allowed(declared)
  return {
    missing: [...need].filter((p) => !have.has(p)),
    unused: [...have].filter((p) => !need.has(p))
  }
}

function toYaml (rules) {
  if (!rules.length) return 'permissions: []\n'
  return `permissions:\n${rules.map((r) => `  - resources: [${r.resources.join(', ')}]\n    verbs: [${r.verbs.join(', ')}]`).join('\n')}\n`
}

/**
 * The `yaml` package: from the project the command runs in (an MDK project has
 * it) or next to this script; null when neither has it. Never from the app
 * being checked: this script reviews untrusted vendor apps, and resolving
 * `yaml` from their directory would load whatever `node_modules/yaml` the
 * vendor committed or bundled, running their code on the reviewer's machine.
 */
function yamlLib (appDir) {
  for (const from of [path.join(process.cwd(), 'package.json'), import.meta.url]) {
    let resolved
    try {
      resolved = createRequire(from).resolve('yaml')
    } catch {
      continue
    }
    // A cwd inside the app under review would resolve into its node_modules.
    if (isInside(resolved, appDir)) continue
    return createRequire(from)('yaml')
  }
  return null
}

function isInside (file, dir) {
  const rel = path.relative(fs.realpathSync(dir), fs.realpathSync(file))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function main (argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')))
  const positional = argv.filter((a) => !a.startsWith('--'))
  for (const f of flags) if (!['--json', '--check', '--write', '--strict'].includes(f)) usage(`unknown flag ${f}`)
  if (positional.length > 1) usage('one app directory at most')
  const appDir = path.resolve(positional[0] || '.')
  if (!fs.existsSync(path.join(appDir, 'mdk-app.yaml'))) usage(`no mdk-app.yaml in ${appDir}`)

  const scanned = scan(appDir)
  if (!scanned) usage(`no mdk-plugin.json in ${appDir}/plugin or ${appDir}`)
  const { root, calls } = scanned
  const { rules, actor, pushes, provisioning } = derive(calls)

  const methods = new Map()
  for (const c of calls) {
    if (!methods.has(c.method)) methods.set(c.method, [])
    methods.get(c.method).push(`${c.file}:${c.line}`)
  }
  const evidence = [...methods.entries()].map(([method, at]) => {
    const spec = specOf(method)
    return { method, ...(spec ? { action: spec.action, resource: spec.resource, verb: spec.verb } : {}), at }
  })

  // --check reads the manifest as it is; with --write too, that is the manifest before the write.
  let declared = null
  let yaml = null
  if (flags.has('--check') || flags.has('--write')) {
    yaml = yamlLib(appDir)
    if (!yaml) usage('--check and --write need the `yaml` package: run from the MDK project (the site) as working directory, or record the check as not run. Never install packages inside the app under review.')
  }
  if (flags.has('--check')) {
    const doc = yaml.parse(fs.readFileSync(path.join(appDir, 'mdk-app.yaml'), 'utf8')) || {}
    declared = Array.isArray(doc.permissions) ? doc.permissions : []
    const bad = malformedRule(declared)
    if (bad !== -1) usage(`mdk-app.yaml: permissions[${bad}] must be { resources: string[], verbs: string[] }`)
  }
  const diff = declared ? compare(rules, declared) : null

  if (flags.has('--write')) {
    const file = path.join(appDir, 'mdk-app.yaml')
    const doc = yaml.parseDocument(fs.readFileSync(file, 'utf8'))
    doc.set('permissions', rules)
    fs.writeFileSync(file, doc.toString(), 'utf8')
  }

  if (flags.has('--json')) {
    console.log(JSON.stringify({ appDir, rules, actor, provisioning, evidence, ...(diff ? { check: diff } : {}), written: flags.has('--write') }, null, 2))
  } else {
    console.log(`Kernel calls in ${path.relative(process.cwd(), root) || '.'}:`)
    if (!evidence.length) console.log('  (none: the plugin makes no Kernel call)')
    for (const e of evidence) {
      const what = e.resource
        ? `${e.resource}:${e.verb} (${e.action})${PUSHES.includes(e.method) ? ' + devices:write' : ''}`
        : e.method === 'registerThing' ? 'pushed action: devices:write unscoped' : 'acts as the operator'
      console.log(`  ${e.method.padEnd(22)} ${what.padEnd(50)} ${e.at.join(', ')}`)
    }
    console.log('\nmdk-app.yaml needs at least:\n')
    console.log(toYaml(rules).replace(/^/gm, '  '))
    if (provisioning) {
      console.log('  Keep devices: write unscoped: registerThing names a device the registry does not know yet, so a rule with resourceNames never matches it.')
    } else if (rules.some((r) => r.resources[0] === 'devices')) {
      console.log('  Scope device rules with resourceNames ["family/brand/worker/device"] patterns, e.g. ["miner/*"].')
      if (pushes) console.log('  A push whose action can be registerThing (one read from the request, say) needs devices: write unscoped.')
    }
    if (actor) console.log('  withActor: routes act as the operator too, so the user\'s own role must allow the same resource and verb.')
    if (diff) {
      if (diff.missing.length) console.log(`\n  --check: the manifest does not allow ${diff.missing.join(', ')}; those calls are refused.`)
      if (diff.unused.length) console.log(`\n  --check: the manifest allows ${diff.unused.join(', ')}, which no call needs${flags.has('--strict') ? '' : ' (--strict fails on this)'}.`)
      if (!diff.missing.length && !diff.unused.length) console.log('\n  --check: the manifest matches the code.')
    }
    if (flags.has('--write')) console.log('\n  wrote permissions into mdk-app.yaml; then run `mdk rbac init` (or `mdk add app ... --accept-permissions`) and `mdk validate app <name>`.')
  }
  const failed = diff && (diff.missing.length || (flags.has('--strict') && diff.unused.length))
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
