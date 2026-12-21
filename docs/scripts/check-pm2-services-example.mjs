#!/usr/bin/env node
// CI gate: examples/pm2-services, which section C of docs/guides/deployment/private-dht.md runs, still works with
// the MDK it ships with. The example is not a workspace and has no tests of its own, so a change to `startServices`
// or `getKernel` would otherwise break it silently. In CI it runs in test/check-pm2-services-example.test.mjs
// (`npm run test:scripts`); run this script for the full list of errors:
//
//   node docs/scripts/check-pm2-services-example.mjs
//
// The checks:
//
// 1. Every name kernel.js and services.js take from @tetherto/mdk-core is one it exports.
// 2. services.js writes a PM2 file, run from a new temporary folder with the mock's password.
// 3. Every PM2 app the guide starts with `pm2 start ecosystem.config.js --only` is in that file.
// 4. Every service in the file joins the bootstrap kernel.js joins: the same list and the same interface.
//
// It needs `npm install` at the repository root, as the example does. PM2 and a running stack are not needed.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const EXAMPLE = path.join(ROOT, 'examples', 'pm2-services')
export const KERNEL = path.join(EXAMPLE, 'kernel.js')
const SERVICES = path.join(EXAMPLE, 'services.js')
const GUIDE = path.join(ROOT, 'docs', 'guides', 'deployment', 'private-dht.md')

const require = createRequire(KERNEL)

/** The names a script destructures from `require('@tetherto/mdk-core')`. */
export function coreNames (source) {
  const m = source.match(/const\s*\{([^}]*)\}\s*=\s*require\('@tetherto\/mdk-core'\)/)
  return m ? m[1].split(',').map((s) => s.split(':')[0].trim()).filter(Boolean) : []
}

/** The PM2 apps a page starts by name, from its `pm2 start ecosystem.config.js --only a,b` lines. */
export function guideApps (text) {
  return [...text.matchAll(/pm2 start ecosystem\.config\.js --only (\S+)/g)].flatMap((m) => m[1].split(','))
}

/** The apps in the PM2 file services.js writes, run from a new temporary folder that is removed after. */
function writtenApps () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm2-services-'))
  try {
    execFileSync(process.execPath, [SERVICES], {
      cwd: dir,
      env: { ...process.env, HOME: path.join(dir, 'home'), AVALON_PASSWORD: 'root', MDK_DHT_BOOTSTRAP: '', MDK_DHT_HOST: '' },
      stdio: 'pipe'
    })
    return require(path.join(dir, 'ecosystem.config.js')).apps
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** The bootstrap kernel.js joins with no MDK_DHT_* set, read from a fresh process. */
function kernelDht () {
  const env = { ...process.env }
  delete env.MDK_DHT_BOOTSTRAP
  delete env.MDK_DHT_HOST
  return JSON.parse(execFileSync(process.execPath, ['-e', `console.log(JSON.stringify(require(${JSON.stringify(KERNEL)}).dht))`], { env }))
}

/** Every disagreement between the example, the PM2 file it writes, and the guide. */
export function check () {
  const errors = []
  const core = require('@tetherto/mdk-core')
  for (const file of [KERNEL, SERVICES]) {
    for (const name of coreNames(fs.readFileSync(file, 'utf8'))) {
      if (!(name in core)) errors.push(`${path.basename(file)} takes ${name} from @tetherto/mdk-core, which does not export it`)
    }
  }
  if (errors.length) return errors

  const apps = writtenApps()
  const names = new Set(apps.map((a) => a.name))
  for (const name of guideApps(fs.readFileSync(GUIDE, 'utf8'))) {
    if (!names.has(name)) errors.push(`the guide starts ${name}, which services.js does not write (it writes ${[...names].join(', ')})`)
  }

  const dht = kernelDht()
  const want = { bootstrap: dht.bootstrap.join(','), host: dht.dhtHost }
  for (const app of apps) {
    const env = app.env || {}
    const got = env.SERVICE === 'dht-bootstrap'
      ? { bootstrap: `${env.MDK_DHT_HOST}:${env.MDK_DHT_PORT}`, host: env.MDK_DHT_HOST }
      : { bootstrap: env.MDK_DHT_BOOTSTRAP, host: env.MDK_DHT_HOST }
    if (got.bootstrap !== want.bootstrap || got.host !== want.host) {
      errors.push(`${app.name} joins ${got.bootstrap} on ${got.host}, but kernel.js joins ${want.bootstrap} on ${want.host}`)
    }
  }
  return errors
}

function main () {
  const errors = check()
  for (const e of errors) console.error(`✖ ${e}`)
  if (errors.length) process.exit(1)
  console.log('✔ examples/pm2-services agrees with the PM2 file it writes and with private-dht.md')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()
