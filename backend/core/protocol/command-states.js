'use strict'

/**
 * Command State Machine — States
 *
 * QUEUED → DISPATCHED → EXECUTING → SUCCESS | FAILED | TIMEOUT
 *
 * Terminal states: SUCCESS, FAILED, TIMEOUT
 * TIMEOUT means the command was sent but its outcome is unconfirmed; it is never retried
 */

const COMMAND_STATES = {
  QUEUED: 'QUEUED',
  DISPATCHED: 'DISPATCHED',
  EXECUTING: 'EXECUTING',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  TIMEOUT: 'TIMEOUT'
}

// The status of a command.request-batch reply: every device queued, some, or none.
const BATCH_STATUSES = Object.freeze({
  QUEUED: 'QUEUED',
  PARTIAL: 'PARTIAL',
  REJECTED: 'REJECTED'
})

const TERMINAL_STATES = [
  COMMAND_STATES.SUCCESS,
  COMMAND_STATES.FAILED,
  COMMAND_STATES.TIMEOUT
]

const COMMAND_TRANSITIONS = {
  [COMMAND_STATES.QUEUED]: [COMMAND_STATES.DISPATCHED, COMMAND_STATES.FAILED],
  [COMMAND_STATES.DISPATCHED]: [COMMAND_STATES.EXECUTING, COMMAND_STATES.TIMEOUT],
  [COMMAND_STATES.EXECUTING]: [COMMAND_STATES.SUCCESS, COMMAND_STATES.FAILED, COMMAND_STATES.TIMEOUT],
  [COMMAND_STATES.TIMEOUT]: [],
  [COMMAND_STATES.SUCCESS]: [],
  [COMMAND_STATES.FAILED]: []
}

const VERIFICATION_STATES = {
  PENDING: 'PENDING',
  VERIFIED: 'VERIFIED',
  UNVERIFIED: 'UNVERIFIED',
  NOT_DECLARED: 'NOT_DECLARED'
}

function isTerminal (state) {
  return TERMINAL_STATES.includes(state)
}

function isValidTransition (from, to) {
  const allowed = COMMAND_TRANSITIONS[from]
  return allowed ? allowed.includes(to) : false
}

module.exports = {
  COMMAND_STATES,
  BATCH_STATUSES,
  TERMINAL_STATES,
  COMMAND_TRANSITIONS,
  VERIFICATION_STATES,
  isTerminal,
  isValidTransition
}
