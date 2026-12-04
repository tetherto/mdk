'use strict'

// Where this site places a miner, declared by every miner Worker as its device
// metadata schema. The Kernel keeps each miner's values by deviceId and the
// overview reads them back with a device.query; nothing else in MDK knows what
// a container, PDU or socket is. Another site declares its own fields.
//
//   container  the container the miner sits in
//   pdu        the PDU it is plugged into, as the container reports it (Bitdeer m30: '1-2')
//   socket     the socket on that PDU ('a3'); a socket without a pdu is a plain rack slot
const MINER_METADATA_SCHEMA = Object.freeze({
  container: Object.freeze({ type: 'string' }),
  pdu: Object.freeze({ type: 'string' }),
  socket: Object.freeze({ type: 'string' })
})

module.exports = { MINER_METADATA_SCHEMA }
