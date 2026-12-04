'use strict'

const test = require('brittle')
const { KERNEL_ACTIONS, PUBLIC_KERNEL_ACTIONS, KERNEL_RESOURCES } = require('@tetherto/mdk-rbac')
const { CALLER_ACTIONS } = require('../../lib/transport/caller-auth')

test('every action the Kernel accepts from a caller has an RBAC check', (t) => {
  t.alike([...Object.keys(KERNEL_ACTIONS), ...PUBLIC_KERNEL_ACTIONS].sort(), [...CALLER_ACTIONS].sort())
  for (const action of PUBLIC_KERNEL_ACTIONS) t.absent(Object.hasOwn(KERNEL_ACTIONS, action), `${action} is sign-in, not evaluated`)
  for (const [action, { resource, verb }] of Object.entries(KERNEL_ACTIONS)) {
    t.ok(KERNEL_RESOURCES[resource].includes(verb), `${action} → ${resource}:${verb}`)
  }
})
