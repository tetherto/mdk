'use strict'

const test = require('brittle')
const { withAppRoles } = require('../../start')

test('withAppRoles - adds the app role an older config lacks, ahead of the gateway', (t) => {
  const roles = ['mocks', 'kernel', 'worker', 'gateway', 'mcp']
  t.alike(withAppRoles(roles, ['backend/gateway-plugins/site']), ['mocks', 'kernel', 'worker', 'app-site', 'gateway', 'mcp'])
})

test('withAppRoles - keeps a config that already lists it, and drops an app role with no plugin dir', (t) => {
  const warnings = []
  const roles = ['kernel', 'app-site', 'app-gone', 'gateway']
  t.alike(withAppRoles(roles, ['backend/gateway-plugins/site'], (w) => warnings.push(w)), ['kernel', 'app-site', 'gateway'])
  t.is(warnings.length, 1)
  t.ok(warnings[0].includes('app-gone'))
})

test('withAppRoles - appends app roles when there is no gateway role', (t) => {
  t.alike(withAppRoles(['kernel'], ['a/site', 'b/fleet']), ['kernel', 'app-site', 'app-fleet'])
})

test('withAppRoles - drops a role this checkout cannot run, such as one from another branch', (t) => {
  const warnings = []
  const roles = ['mocks', 'mocks-retired', 'kernel', 'worker-retired', 'gateway']
  t.alike(withAppRoles(roles, [], (w) => warnings.push(w)), ['mocks', 'kernel', 'gateway'])
  t.is(warnings.length, 2)
  t.ok(warnings[0].includes('mocks-retired') && warnings[0].includes('pm2.roles'))
})

test('deploy/roles.js lists exactly the roles run-process.js runs', (t) => {
  const fs = require('fs')
  const path = require('path')
  const { SITE_ROLES } = require('../../deploy/roles')
  // run-process.js starts a role when loaded, so read its ROLES table instead of requiring it.
  const src = fs.readFileSync(path.join(__dirname, '../../deploy/run-process.js'), 'utf8')
  const table = /const ROLES = \{([\s\S]*?)\n\}/.exec(src)[1]
  const keys = [...table.matchAll(/^\s+'?([a-z-]+)'?:/gm)].map((m) => m[1])
  t.alike([...keys].sort(), [...SITE_ROLES].sort())
})

test('withDhtRole - adds the private DHT bootstrap first when site.deploy.json has a dht section', (t) => {
  const { withDhtRole } = require('../../start')
  t.alike(withDhtRole(['mocks', 'kernel'], { host: '127.0.0.1', port: 49737 }), ['dht-bootstrap', 'mocks', 'kernel'])
  t.alike(withDhtRole(['dht-bootstrap', 'kernel'], { host: '127.0.0.1' }), ['dht-bootstrap', 'kernel'], 'already listed')
})

test('withDhtRole - drops the role without a dht section, or with an external bootstrap list', (t) => {
  const { withDhtRole } = require('../../start')
  const warnings = []
  t.alike(withDhtRole(['dht-bootstrap', 'kernel'], undefined, (w) => warnings.push(w)), ['kernel'])
  t.alike(withDhtRole(['dht-bootstrap', 'kernel'], { bootstrap: ['10.0.0.5:49737'] }, (w) => warnings.push(w)), ['kernel'])
  t.alike(withDhtRole(['kernel'], undefined), ['kernel'], 'public DHT, nothing to add')
  t.is(warnings.length, 2)
})

test('dhtPortConflict - stops the start when another process holds the bootstrap port', async (t) => {
  const { dhtPortConflict } = require('../../start')
  const conf = { host: '127.0.0.1', port: 49737, bootstrap: null }
  const msg = await dhtPortConflict(conf, { portFree: async () => false, ownBootstrapHolds: () => false })
  t.ok(msg.startsWith('ERR_DHT_PORT_IN_USE: UDP 127.0.0.1:49737'))
  t.ok(msg.includes('lsof -nP -iUDP:49737') && msg.includes('dht.port'), 'names the check and the fix')
  t.ok(msg.includes('HyperDHT\'s default port') && msg.includes('31737'), 'names HyperDHT and the MDK default on 49737')
  const other = await dhtPortConflict({ ...conf, port: 50000 }, { portFree: async () => false, ownBootstrapHolds: () => false })
  t.absent(other.includes('HyperDHT\'s default port'), 'no HyperDHT hint on another port')
})

test('dhtPortConflict - passes a free port, this site\'s own running bootstrap, and a site with no bootstrap role', async (t) => {
  const { dhtPortConflict } = require('../../start')
  const conf = { host: '127.0.0.1', port: 49737, bootstrap: null }
  t.is(await dhtPortConflict(conf, { portFree: async () => true, ownBootstrapHolds: () => false }), null)
  t.is(await dhtPortConflict(conf, { portFree: async () => false, ownBootstrapHolds: () => true }), null, 'npm start run again')
  t.is(await dhtPortConflict(null), null, 'public DHT')
  t.is(await dhtPortConflict({ ...conf, bootstrap: ['10.0.0.5:49737'] }), null, 'external bootstrap list')
})

test('udpPortFree - sees a UDP port another socket holds', async (t) => {
  const dgram = require('dgram')
  const { udpPortFree } = require('../../deploy/dht-port')
  const holder = dgram.createSocket('udp4')
  await new Promise((resolve) => holder.bind(0, '127.0.0.1', resolve))
  const { port } = holder.address()
  t.is(await udpPortFree('127.0.0.1', port), false)
  await new Promise((resolve) => holder.close(resolve))
  t.is(await udpPortFree('127.0.0.1', port), true)
})

test('dhtPortConflict - a bootstrap of this site left on an old dht.port does not hide a conflict on the new one', async (t) => {
  const { dhtPortConflict } = require('../../start')
  const asked = []
  const ownBootstrapHolds = (host, port) => {
    asked.push(`${host}:${port}`)
    return port === 49737
  }
  const msg = await dhtPortConflict({ host: '127.0.0.1', port: 50000, bootstrap: null }, { portFree: async () => false, ownBootstrapHolds })
  t.ok(msg.startsWith('ERR_DHT_PORT_IN_USE: UDP 127.0.0.1:50000'))
  t.alike(asked, ['127.0.0.1:50000'], 'asks about the configured address')
})

test('holdsUdpPort - matches the exact address a process holds', async (t) => {
  const { execFileSync } = require('child_process')
  try {
    execFileSync('lsof', ['-v'], { stdio: 'ignore' })
  } catch (err) {
    if (err.code === 'ENOENT') return t.comment('lsof not installed')
  }
  const dgram = require('dgram')
  const { holdsUdpPort } = require('../../start')
  const socket = dgram.createSocket('udp4')
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve))
  const { port } = socket.address()
  t.is(holdsUdpPort(process.pid, '127.0.0.1', port), true)
  t.is(holdsUdpPort(process.pid, '127.0.0.2', port), false, 'another address')
  t.is(holdsUdpPort(process.pid, '127.0.0.1', port === 65535 ? port - 1 : port + 1), false, 'another port')
  await new Promise((resolve) => socket.close(resolve))
})

test('udpPortFree - passes a bind error other than EADDRINUSE back, rather than calling it a conflict', async (t) => {
  const { udpPortFree } = require('../../deploy/dht-port')
  // TEST-NET-3: never an address of this machine.
  await t.exception(udpPortFree('203.0.113.1', 49737), /EADDRNOTAVAIL/)
})

test('withDhtRole - runs the bootstrap for an empty dht.bootstrap list, which the roles join as no list', (t) => {
  const { withDhtRole } = require('../../start')
  const { parseBootstrap } = require('@tetherto/mdk-core')
  // start.js passes backend/site's parsed DHT_CONF, where `bootstrap: []` parses to null.
  const dht = { host: '127.0.0.1', port: 49737, bootstrap: parseBootstrap([]) }
  t.alike(withDhtRole(['kernel'], dht, () => t.fail('no warning')), ['dht-bootstrap', 'kernel'])
})

test('dhtPortConflict - an IPv6 dht.host gets the bootstrap\'s host error, not a port conflict', async (t) => {
  const { dhtPortConflict } = require('../../start')
  await t.exception(dhtPortConflict({ host: '::1', port: 49737, bootstrap: null }), /ERR_MDK_DHT_HOST_INVALID: .*"::1"/)
})
