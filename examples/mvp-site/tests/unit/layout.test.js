'use strict'

const test = require('brittle')
const { buildContainerLayout, formatPos } = require('../../backend/gateway-plugins/site/lib/layout')

const container = (pduData) => ({ last: { snap: { stats: { container_specific: { pdu_data: pduData } } } } })
const at = (minerId, pdu, socket) => ({ minerId, pdu, socket })

test('layout - formatPos labels a PDU socket, or a slot alone', (t) => {
  t.is(formatPos('1-2', 'a3'), '1-2_a3')
  t.is(formatPos(null, '3'), '3')
})

test('layout - reports the miners it cannot place, with the reason', (t) => {
  const res = buildContainerLayout(container([{ pdu: '1-1', sockets: [{ socket: 'a1', enabled: true, power_w: 3000 }] }]), [
    at('m1', '1-1', 'a1'),
    at('dup', '1-1', 'a1'),
    at('nosocket', '1-1', undefined),
    at('slot', undefined, '5'),
    at('ghost', '9-9', 'a1')
  ])

  t.is(res.pdus[0].sockets[0].minerId, 'm1', 'the first miner on a socket keeps it')
  t.alike(res.unplaced, [
    { minerId: 'dup', pos: '1-1_a1', reason: 'duplicate_pos' },
    { minerId: 'nosocket', pos: null, reason: 'no_pos' },
    { minerId: 'slot', pos: '5', reason: 'no_pdu' },
    { minerId: 'ghost', pos: '9-9_a1', reason: 'unknown_pdu' }
  ])
})

test('layout - builds the PDUs from miners, in natural order, when the container reports none', (t) => {
  const res = buildContainerLayout({}, [at('m10', '1-2', '10'), at('m2', '1-2', '2'), at('m1', '1-1', 'a1')])
  t.alike(res.pdus.map((p) => [p.pdu, p.reported, p.sockets.map((s) => s.pos)]), [
    ['1-1', false, ['1-1_a1']],
    ['1-2', false, ['1-2_2', '1-2_10']]
  ])
  t.alike(res.unplaced, [])
})
