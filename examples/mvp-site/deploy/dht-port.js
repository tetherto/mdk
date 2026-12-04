'use strict'

// The private HyperDHT bootstrap's UDP port (site.deploy.json `dht.port`).
// When something else holds it, the dht-bootstrap role cannot start, yet every
// other role still comes up `online`: they just never find each other, and
// sign-in answers 503. start.js checks the port before starting PM2, and the
// role reports the same message if the port is taken later.

const dgram = require('dgram')
const { DEFAULT_PORT: DHT_DEFAULT_PORT } = require('@tetherto/mdk-core/lib/dht-bootstrap')

// HyperDHT's own default port, which QVAC and other HyperDHT apps take first.
const HYPERDHT_DEFAULT_PORT = 49737

// Resolves true when `host:port` can be bound for UDP right now, false when
// something holds it. Any other bind error (EADDRNOTAVAIL for a `host` this
// machine no longer has) rejects: it is not a port conflict.
const udpPortFree = (host, port) => new Promise((resolve, reject) => {
  const socket = dgram.createSocket('udp4')
  socket.once('error', (err) => {
    socket.close()
    if (err.code === 'EADDRINUSE') resolve(false)
    else reject(err)
  })
  socket.bind(port, host, () => socket.close(() => resolve(true)))
})

const dhtPortInUseMessage = (host, port) =>
  `ERR_DHT_PORT_IN_USE: UDP ${host}:${port}, the site's private HyperDHT bootstrap (dht.port in config/site.deploy.json), ` +
  'is already in use. Without it the site\'s processes cannot reach each other, and sign-in answers 503.\n' +
  `  Find what holds it:  lsof -nP -iUDP:${port}\n` +
  '  Then stop that process (another MDK site: run `npm run stop:pm2` in its directory), ' +
  'or set dht.port in config/site.deploy.json to a free port.' +
  (port === HYPERDHT_DEFAULT_PORT
    ? `\n  ${HYPERDHT_DEFAULT_PORT} is HyperDHT's default port, used by QVAC and other HyperDHT apps; the MDK default is ${DHT_DEFAULT_PORT}.`
    : '')

module.exports = { udpPortFree, dhtPortInUseMessage }
