'use strict'

// A container's PDU → socket → miner layout, for the container detail grid.
//
// This site's own model, not MDK's: each miner Worker declares
// `container`, `pdu` and `socket` as its device metadata
// (backend/miner-metadata.js), the Kernel keeps them by deviceId, and the
// overview reads them back with mdkClient.queryDevices(). This joins them to
// the PDUs the container Worker reports in stats.container_specific.pdu_data.
// A socket without a pdu is a slot of a plain rack ('3').

const POS_SEP = '_'

// The label the UI shows for a placement: '<pdu>_<socket>', or the slot alone.
const formatPos = (pdu, socket) => (pdu ? `${pdu}${POS_SEP}${socket}` : String(socket))

const byName = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })

const posOf = (p) => (p.socket ? formatPos(p.pdu, p.socket) : null)

/**
 * @param {object}   container   container thing ({ last.snap.stats.container_specific.pdu_data }),
 *   or `{}` for a container no Worker reports
 * @param {object[]} placements  `{ minerId, pdu, socket }` of the miners in this container
 * @returns {{
 *   pdus: Array<{ pdu, reported, offline, powerW, sockets: Array<{ socket, pos, minerId, reported, enabled, powerW }> }>,
 *   unplaced: Array<{ minerId, pos, reason: 'no_pos'|'no_pdu'|'unknown_pdu'|'duplicate_pos' }>
 * }}
 *   A socket the container did not report (its PDU is offline) still carries
 *   its miner, with `reported: false`. A miner on a PDU the container does not
 *   report at all is `unplaced`, as is one with no socket. A container that
 *   reports no PDUs (no PDU telemetry, or no snapshot yet) gets them from its
 *   miners instead, every PDU and socket `reported: false`.
 */
function buildContainerLayout (container, placements = []) {
  const pduData = container?.last?.snap?.stats?.container_specific?.pdu_data || []
  const fromMiners = pduData.length === 0
  const reportedPdus = new Set(pduData.map((p) => p.pdu))

  const byPdu = new Map() // pdu → Map(socket → minerId)
  const unplaced = []
  for (const p of placements) {
    let reason = null
    if (!p.socket) reason = 'no_pos'
    else if (!p.pdu) reason = 'no_pdu'
    else if (!fromMiners && !reportedPdus.has(p.pdu)) reason = 'unknown_pdu'
    else if (byPdu.get(p.pdu)?.has(p.socket)) reason = 'duplicate_pos'
    if (reason) {
      unplaced.push({ minerId: p.minerId, pos: posOf(p), reason })
      continue
    }
    if (!byPdu.has(p.pdu)) byPdu.set(p.pdu, new Map())
    byPdu.get(p.pdu).set(p.socket, p.minerId)
  }

  const socketOf = (pdu, socket, minerId, reading) => ({
    socket,
    pos: formatPos(pdu, socket),
    minerId,
    reported: !!reading,
    enabled: reading?.enabled ?? null,
    powerW: reading?.power_w ?? null
  })

  if (fromMiners) {
    const pdus = [...byPdu.keys()].sort(byName).map((pdu) => ({
      pdu,
      reported: false,
      offline: false,
      powerW: null,
      sockets: [...byPdu.get(pdu)]
        .sort(([a], [b]) => byName(a, b))
        .map(([socket, minerId]) => socketOf(pdu, socket, minerId, null))
    }))
    return { pdus, unplaced }
  }

  const pdus = pduData.map((p) => {
    const assigned = new Map(byPdu.get(p.pdu) || [])
    const sockets = (p.sockets || []).map((s) => {
      const minerId = assigned.get(s.socket) ?? null
      assigned.delete(s.socket)
      return socketOf(p.pdu, s.socket, minerId, s)
    })
    for (const [socket, minerId] of assigned) sockets.push(socketOf(p.pdu, socket, minerId, null))
    return { pdu: p.pdu, reported: true, offline: !!p.offline, powerW: p.power_w ?? null, sockets }
  })
  return { pdus, unplaced }
}

module.exports = { buildContainerLayout, formatPos }
