'use strict'

/**
 * Proxy that exposes each action name as a method for ActionApprover execution.
 *
 * Every action name routes to callTargets(): an action is a Worker-defined
 * string, so it must never reach a real ActionCaller method (getWriteCalls,
 * _callTarget, ...). `then` is left undefined so the proxy is not a thenable.
 *
 * `hooks.beforeCall(action, params, targets)` runs first and may throw to stop
 * the action (the approver then marks it FAILED): the Action Manager uses it
 * to check the action against the policy in force when it executes.
 * @param {import('../action-caller').ActionCaller} actionCaller
 * @param {{ beforeCall?: (action: string, params: any[], targets: object) => Promise<void>|void }} [hooks]
 */
function createActionCallerProxy (actionCaller, hooks = {}) {
  return new Proxy({}, {
    get: (target, property) => {
      if (typeof property !== 'string' || property === 'then') return undefined
      return async (...payload) => {
        const [params, targets] = payload
        if (hooks.beforeCall) await hooks.beforeCall(property, params, targets)
        return actionCaller.callTargets(property, params, targets)
      }
    }
  })
}

module.exports = { createActionCallerProxy }
