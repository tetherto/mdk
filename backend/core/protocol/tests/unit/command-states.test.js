'use strict'

const test = require('brittle')
const { COMMAND_STATES, TERMINAL_STATES, COMMAND_TRANSITIONS, isTerminal, isValidTransition } = require('../../command-states')

test('command-states - SUCCESS, FAILED and TIMEOUT are terminal; the rest are not', (t) => {
  t.alike(TERMINAL_STATES.sort(), ['FAILED', 'SUCCESS', 'TIMEOUT'])
  for (const state of Object.values(COMMAND_STATES)) t.is(isTerminal(state), TERMINAL_STATES.includes(state), state)
  t.absent(isTerminal('NOPE'))
})

test('command-states - only the declared transitions are valid', (t) => {
  t.ok(isValidTransition('QUEUED', 'DISPATCHED'))
  t.ok(isValidTransition('QUEUED', 'FAILED'))
  t.ok(isValidTransition('DISPATCHED', 'EXECUTING'))
  t.ok(isValidTransition('DISPATCHED', 'TIMEOUT'))
  t.ok(isValidTransition('EXECUTING', 'SUCCESS'))
  t.absent(isValidTransition('QUEUED', 'SUCCESS'), 'no skipping ahead')
  t.absent(isValidTransition('DISPATCHED', 'QUEUED'), 'no going back')
  for (const terminal of TERMINAL_STATES) t.alike(COMMAND_TRANSITIONS[terminal], [], `${terminal} leads nowhere`)
  t.absent(isValidTransition('NOPE', 'QUEUED'), 'an unknown state has no transitions')
})
