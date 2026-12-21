'use strict'

// The Kernel for the services that services.js generates. Those are Gateways and Workers only, so the Kernel is
// this script's: it joins the same private bootstrap, admits the Workers, and waits for one to register with its
// devices. It runs on your Kernel's own store, `~/.mdk`, where the generated services look for it, and leaves that
// store's access policy and service accounts as they are.
//
//   node kernel.js      after the bootstrap is serving, and before the Gateway and the Worker start
//
// docs/guides/deployment/private-dht.md walks through the order. docs/scripts/check-pm2-services-example.mjs checks this
// example against the PM2 file services.js writes, in CI.

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { getKernel, waitForDiscovery, dhtFromEnv, DEFAULT_TOPIC_FILE } = require('@tetherto/mdk-core')

// The bootstrap services.js generates, and the interface every service binds. MDK_DHT_BOOTSTRAP and MDK_DHT_HOST, which
// the generated services read, override them.
const dht = { bootstrap: ['127.0.0.1:31737'], dhtHost: '127.0.0.1', ...dhtFromEnv() }

// The Kernel and the Workers meet on a topic they read from this file. Whichever starts first has to leave it
// for the other, so write it before the Kernel boots when it isn't there.
const ensureTopicFile = (file = DEFAULT_TOPIC_FILE) => {
  if (fs.existsSync(file)) return
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  // Written to a temporary file and linked into place, so a Worker never reads it half-written. The link fails if the
  // file has appeared since the check, and the topic another process wrote is then the one every process reads.
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`
  fs.writeFileSync(tmp, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  try {
    fs.linkSync(tmp, file)
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  } finally {
    fs.unlinkSync(tmp)
  }
}

const main = async () => {
  ensureTopicFile()
  const kernel = await getKernel({
    hrpc: dht,
    // Admits any Worker on the stack's topic. For local development only: list each Worker's key in
    // `workerKeys` anywhere else.
    discovery: { allowAnyWorker: true },
    handleSignals: true
  })
  console.log('Kernel started. Start the Gateway and the Worker now.')

  // Resolves once a Worker is READY with at least one device, or with whatever has registered after two minutes. The
  // Kernel keeps running either way: it holds the key a Worker restarted under PM2 needs.
  const workers = (await waitForDiscovery(kernel, { timeoutMs: 120000 })).filter((w) => w.state === 'READY')
  if (!workers.length) console.warn('No Worker registered within two minutes: check the Worker with pm2 logs, then restart it.')
  for (const worker of workers) console.log(`Worker registered: ${worker.workerId}, with ${(worker.deviceIds || []).join(', ')}`)
  console.log('Kernel running. Press Ctrl+C to stop.')
}

module.exports = { dht, ensureTopicFile }
if (require.main === module) main().catch((err) => { console.error(err); process.exit(1) })
