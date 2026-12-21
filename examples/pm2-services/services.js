'use strict'

// Writes the PM2 files for a small stack on a private HyperDHT: a bootstrap, a Gateway, and one Avalon Worker.
// Run it from this folder, inside an MDK checkout with `npm install` run at its root:
//
//   AVALON_PASSWORD=<password> node services.js
//
// It writes ecosystem.config.js, mdk/ and mdk-workers/ here. kernel.js is the Kernel those services need.
// docs/guides/deployment/private-dht.md walks through both.

const path = require('path')
const { startServices } = require('@tetherto/mdk-core')

const main = async () => {
  if (!process.env.AVALON_PASSWORD) throw new Error('ERR_ENV_NOT_SET: set AVALON_PASSWORD to the miner\'s password')
  await startServices({
    runtime: 'pm2',
    // The MDK checkout the services run from, and resolve their packages in: the one this folder is in.
    repoRoot: path.resolve(__dirname, '..', '..'),
    // A bootstrap on 127.0.0.1:31737, and every service bound to that interface. kernel.js joins the same one: if you
    // change it here, start kernel.js with MDK_DHT_BOOTSTRAP and MDK_DHT_HOST set to match.
    dht: {},
    services: [
      { kind: 'gateway', name: 'gw', port: 3000 },
      {
        kind: 'worker',
        name: 'avalon-r1',
        worker: '@tetherto/mdk-worker-avalon',
        type: 'A1346',
        rack: 'r1',
        devices: [{ id: 'av-1', opts: { address: '127.0.0.1', port: 4028, password: process.env.AVALON_PASSWORD } }]
      }
    ]
  })
  console.log('Wrote ecosystem.config.js.')
}

main().catch((err) => { console.error(err); process.exit(1) })
