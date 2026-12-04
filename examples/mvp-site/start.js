'use strict'

// Generates ecosystem.config.js from config/site.deploy
// starts PM2 processes and exits

const path = require('path')
const fs = require('fs')
const net = require('net')
const { execFileSync } = require('child_process')
const { SITE_ROLES } = require('./deploy/roles')
const exampleDir = __dirname
// Loaded on use: requiring this file (tests) must not need a config/site.deploy.json.
const loadSite = () => require('./backend/site')
const { udpPortFree, dhtPortInUseMessage } = require('./deploy/dht-port')

const ecosystemPath = path.join(exampleDir, 'deploy', 'ecosystem.config.js')

// Each gateway plugin dir runs as an app in its own `app-<basename>` role, so
// those roles follow gateway.pluginDirs: one missing from pm2.roles (a config
// written before apps existed) is added ahead of the gateway, and one naming
// no plugin dir is dropped instead of crash-looping under PM2. So is any other
// role run-process.js does not know (see deploy/roles.js).
const withAppRoles = (roles, pluginDirs, warn = console.warn) => {
  const appRoles = pluginDirs.map((dir) => `app-${path.basename(dir)}`)
  const kept = roles.filter((role) => {
    if (role.startsWith('app-')) {
      if (appRoles.includes(role)) return true
      warn(`skipping pm2 role "${role}": no gateway.pluginDirs entry named ${role.slice(4)}`)
      return false
    }
    if (SITE_ROLES.includes(role)) return true
    warn(`skipping pm2 role "${role}": this checkout has no such role (remove it from config/site.deploy.json pm2.roles)`)
    return false
  })
  const missing = appRoles.filter((role) => !kept.includes(role))
  const at = kept.includes('gateway') ? kept.indexOf('gateway') : kept.length
  return [...kept.slice(0, at), ...missing, ...kept.slice(at)]
}

// The dht-bootstrap role runs the private HyperDHT bootstrap whenever
// site.deploy.json has a `dht` section without its own `bootstrap` list: it is
// added first when pm2.roles lacks it, and dropped when there is nothing for it
// to run (no `dht`, so the site stays on the public DHT, or an external list).
// `dht` is the parsed section (backend/site's DHT_CONF), so an empty
// `bootstrap` list means none here too, as it does for the roles that join it.
const DHT_ROLE = 'dht-bootstrap'
const withDhtRole = (roles, dht, warn = console.warn) => {
  const wanted = Boolean(dht) && !dht.bootstrap
  const listed = roles.includes(DHT_ROLE)
  if (wanted && !listed) return [DHT_ROLE, ...roles]
  if (!wanted && listed) {
    warn(`skipping pm2 role "${DHT_ROLE}": site.deploy.json has ${dht ? 'its own dht.bootstrap list' : 'no dht section'}`)
    return roles.filter((role) => role !== DHT_ROLE)
  }
  return roles
}

// Whether process `pid` holds UDP `host:port` (or the port on every interface).
// lsof exits 1 when it holds nothing there; without lsof there is no telling,
// so trust PM2 rather than refuse to start the site again.
const holdsUdpPort = (pid, host, port) => {
  let out
  try {
    out = execFileSync('lsof', ['-nP', '-a', '-p', String(pid), `-iUDP:${port}`, '-Fn'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (err) {
    return err.code === 'ENOENT'
  }
  return out.split('\n').some((line) => line === `n${host}:${port}` || line === `n*:${port}`)
}

// This site's dht-bootstrap is online under PM2 and holds `host:port`, so
// `npm start` run again is what holds the port. One left on an old dht.port
// does not count: the new port's holder is a real conflict.
const ownDhtBootstrapHolds = (host, port) => {
  let list
  try {
    list = JSON.parse(execFileSync('pm2', ['jlist'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    return false
  }
  return list.some((p) => p.name === DHT_ROLE && p.pm2_env?.pm_cwd === exampleDir && p.pm2_env?.status === 'online' &&
    holdsUdpPort(p.pid, host, port))
}

// A bootstrap port held by anything else stops the start here: under PM2 the
// role would only crash-loop while every other role comes up online, and the
// site would look healthy but answer 503 on sign-in. Returns the message, or null.
const dhtPortConflict = async (dhtConf, { portFree = udpPortFree, ownBootstrapHolds = ownDhtBootstrapHolds } = {}) => {
  if (!dhtConf || dhtConf.bootstrap) return null
  // The error startDhtBootstrap raises, rather than a udp4 bind failure on an IPv6 host.
  if (net.isIP(dhtConf.host) !== 4) {
    throw new Error(`ERR_MDK_DHT_HOST_INVALID: the bootstrap host must be an IPv4 address, got "${dhtConf.host}"`)
  }
  if (await portFree(dhtConf.host, dhtConf.port)) return null
  if (ownBootstrapHolds(dhtConf.host, dhtConf.port)) return null
  return dhtPortInUseMessage(dhtConf.host, dhtConf.port)
}

const buildApps = (deploy, dhtConf) => {
  const { script, roles, ...pm2Defaults } = deploy.pm2
  const env = { MDK_DISCOVERY: deploy.discovery }
  return withAppRoles(withDhtRole(roles, dhtConf), deploy.gateway.pluginDirs || []).map((role) => ({
    ...pm2Defaults,
    name: role,
    script: path.join(exampleDir, script),
    args: ['--role', role],
    cwd: exampleDir,
    env
  }))
}

const writeEcosystemConfig = (apps) => {
  fs.mkdirSync(path.dirname(ecosystemPath), { recursive: true })
  fs.writeFileSync(
    ecosystemPath,
    `// Auto-generated by start.js from config/site.deploy.json — do not edit directly.\nmodule.exports = ${JSON.stringify({ apps }, null, 2)}\n`
  )
}

const main = async () => {
  const { deploy, DHT_CONF } = loadSite()
  const conflict = await dhtPortConflict(DHT_CONF)
  if (conflict) {
    console.error(conflict)
    process.exit(1)
  }

  const apps = buildApps(deploy, DHT_CONF)
  writeEcosystemConfig(apps)
  console.log(`wrote ${path.relative(exampleDir, ecosystemPath)}`)

  execFileSync('pm2', ['start', ecosystemPath], { stdio: 'inherit', cwd: exampleDir })
  console.log(`PM2 processes started — open http://localhost:${deploy.gateway.port}/ once \`pm2 list\` shows all apps online`)
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}

module.exports = { withAppRoles, withDhtRole, dhtPortConflict, holdsUdpPort }
