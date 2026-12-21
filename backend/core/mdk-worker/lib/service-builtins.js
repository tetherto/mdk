'use strict'

/**
 * Legacy worker-infra surface served by the runtime from injected services —
 * the query types and commands the adapter-era workers answered from the
 * manager's store rather than the device. Each entry is active only when its backing
 * service is present in the runtime's `services` object:
 *
 *   logHistory   → telemetry `logs`, `historical_logs`, `logs_multi`
 *   settings     → telemetry `settings`, command `saveSettings`
 *   provisioning → telemetry `thing_config`, `list`, `count`, `config`,
 *                  commands `registerThing`, `updateThing`, `forgetThings`
 *   stats        → telemetry `stats`
 *   comments     → commands `saveComment`, `editComment`, `deleteComment`
 *   actions      → `write.calls.request`
 *   pool         → telemetry `ext_data` (scheduler-driven pool workers)
 *
 * These never reach plugin handlers: they are worker infrastructure, not
 * device translation.
 *
 * Telemetry handlers receive (services, deviceId, params, rt) where rt is
 * runtime context: { workerId, metadata, deviceIds }. When provisioning is
 * present, `list` shadows the runtime's bare devices list with the legacy
 * thing list ({ things: [{ id, code, type, tags, info, comments, last? }] })
 * that adapter-era gateways read.
 */

// Upper bound on caller-supplied device id lists (logs_multi, stats): each
// id costs a store walk, so an unbounded list is a cheap way to pin the worker.
// A list is honored on Worker-scoped requests only: a request addressed to a
// device reads that device, whatever the list names (the `_addressed` rule),
// since the Kernel authorized the caller for the addressed device alone.
const MAX_DEVICE_IDS = 1000

const TELEMETRY_BUILTINS = {
  logs: {
    service: 'logHistory',
    handle: async (services, deviceId, params) => ({
      logs: await services.logHistory.tailLog(_addressed(params, 'thingId', deviceId))
    })
  },
  historical_logs: {
    service: 'logHistory',
    handle: async (services, deviceId, params) => ({
      logs: await services.logHistory.getHistoricalLogs(_addressed(params, 'thingId', deviceId))
    })
  },
  logs_multi: {
    service: 'logHistory',
    handle: async (services, deviceId, params, rt) => {
      const deviceIds = deviceId
        ? [deviceId]
        : (params.deviceIds !== undefined ? _deviceIdList(params.deviceIds) : rt.deviceIds)
      const allLogs = []
      for (const id of deviceIds) {
        try {
          const logs = await services.logHistory.tailLog({ ...params, thingId: id })
          allLogs.push(...(Array.isArray(logs) ? logs : []))
        } catch (e) {
          // one unreadable device log must not fail the multi-pull
        }
      }
      return { logs: allLogs }
    }
  },
  settings: {
    service: 'settings',
    handle: async (services) => ({
      settings: await services.settings.getSettings()
    })
  },
  thing_config: {
    service: 'provisioning',
    handle: async (services, deviceId, params) => ({
      config: await services.provisioning.getThingConf(_addressed(params, 'thingId', deviceId))
    })
  },
  list: {
    service: 'provisioning',
    handle: async (services, deviceId, params, rt) => {
      // Addressed to a device, the list is that device: the caller's query and
      // paging would otherwise reach the Worker's other records.
      const devices = services.provisioning.listDevices(deviceId
        ? { ...params, query: { id: deviceId }, offset: 0, limit: 1 }
        : { ...params, offset: params.offset ?? 0, limit: params.limit ?? 100 })
      const things = devices.map((dev) => ({
        id: dev.id,
        code: dev.code,
        type: dev.type,
        tags: dev.tags,
        info: dev.info,
        rack: rt.workerId,
        comments: dev.comments,
        address: dev.opts && dev.opts.address,
        port: dev.opts && dev.opts.port,
        ...(params.status && services.snaps ? { last: services.snaps.getLast(dev.id) || {} } : {})
      }))
      return { things }
    }
  },
  count: {
    service: 'provisioning',
    handle: async (services) => ({
      count: services.provisioning.listDeviceIds().length
    })
  },
  config: {
    service: 'provisioning',
    handle: async (services, deviceId, params, rt) => ({
      config: { workerId: rt.workerId, contract: rt.metadata }
    })
  },
  stats: {
    service: 'stats',
    handle: async (services, deviceId, params) => ({
      stats: await services.stats.aggrStats(
        deviceId ? [deviceId] : (params.deviceIds === undefined ? undefined : _deviceIdList(params.deviceIds)),
        params.opts || {}
      )
    })
  },
  ext_data: {
    service: 'pool',
    handle: async (services, deviceId, params) => ({
      extData: await services.pool.getWrkExtData({ query: params })
    })
  }
}

// Command handlers receive (services, deviceId, params, rt), rt being
// { requesterId }: the caller identity the Kernel authenticated and forwards
// with the command, or null (an older Kernel, or an in-process dispatch).
//
// The Kernel authorizes a device-addressed command for that one device. So a
// command that acts on the whole Worker (registers a device, rewrites
// settings) is refused when it arrives addressed to a device, and forgetThings
// addressed to a device forgets that device only, whatever query it carries.
const COMMAND_BUILTINS = {
  registerThing: {
    service: 'provisioning',
    handle: (services, deviceId, params) => services.provisioning.registerThing(_workerScoped('registerThing', deviceId, params))
  },
  updateThing: {
    service: 'provisioning',
    handle: (services, deviceId, params) => services.provisioning.updateThing(_addressed(params, 'id', deviceId))
  },
  forgetThings: {
    service: 'provisioning',
    handle: async (services, deviceId, params) => ({
      // `all` is overridden, not just the query: forgetThings treats `all: true` as
      // permission to replace the query with every device, so a caller admitted for
      // one device could otherwise clear the Worker's whole store by sending it.
      removed: await services.provisioning.forgetThings(deviceId ? { ...params, all: false, query: { id: deviceId } } : params)
    })
  },
  saveSettings: {
    service: 'settings',
    handle: (services, deviceId, params) => services.settings.saveSettingsEntries(_workerScoped('saveSettings', deviceId, params))
  },
  saveComment: {
    service: 'comments',
    handle: (services, deviceId, params, rt) => services.comments.saveThingComment(..._commentArgs(params, deviceId, rt))
  },
  editComment: {
    service: 'comments',
    handle: (services, deviceId, params, rt) => services.comments.editThingComment(..._commentArgs(params, deviceId, rt))
  },
  deleteComment: {
    service: 'comments',
    handle: (services, deviceId, params, rt) => services.comments.deleteThingComment(..._commentArgs(params, deviceId, rt))
  }
}

function _workerScoped (command, deviceId, params) {
  if (deviceId) throw new Error(`ERR_COMMAND_WORKER_SCOPE_REQUIRED: ${command} acts on the whole Worker; send it Worker-scoped, not to device ${deviceId}`)
  return params
}

// A comment's author is the identity the Kernel authenticated: the caller's
// `user` param is dropped so it can neither forge an author nor be refused for
// naming its own account differently. Without a forwarded identity the
// comments service falls back to `user` (or refuses, when configured with
// requireAuthenticatedUser).
function _commentArgs (params, deviceId, rt) {
  const req = _addressed(params, 'thingId', deviceId)
  const requesterId = rt && typeof rt.requesterId === 'string' && rt.requesterId ? rt.requesterId : null
  if (!requesterId) return [req]
  delete req.user
  return [req, { user: requesterId }]
}

// Contract entries for the built-in commands, merged into the published
// capability payload — the Kernel dispatcher rejects commands that are not
// declared (ERR_COMMAND_NOT_IN_CAPABILITIES).
const COMMAND_CONTRACT_ENTRIES = {
  registerThing: {
    name: 'registerThing',
    description: 'Register a new device config. Takes effect on runtime restart.',
    params: [
      { name: 'info', type: 'object' },
      { name: 'opts', type: 'object' }
    ]
  },
  updateThing: {
    name: 'updateThing',
    description: 'Update a persisted device config. Takes effect on runtime restart.',
    params: [
      { name: 'info', type: 'object' },
      { name: 'opts', type: 'object' }
    ]
  },
  forgetThings: {
    name: 'forgetThings',
    description: 'Remove persisted device configs. Takes effect on runtime restart.',
    params: [
      { name: 'query', type: 'object' }
    ]
  },
  saveSettings: {
    name: 'saveSettings',
    description: 'Update worker settings.',
    params: []
  },
  saveComment: {
    name: 'saveComment',
    description: 'Add a comment to a device.',
    params: [
      { name: 'comment', type: 'string' },
      { name: 'user', type: 'string' }
    ]
  },
  editComment: {
    name: 'editComment',
    description: 'Edit an existing comment.',
    params: [
      { name: 'id', type: 'string' },
      { name: 'comment', type: 'string' },
      { name: 'user', type: 'string' }
    ]
  },
  deleteComment: {
    name: 'deleteComment',
    description: 'Delete a comment.',
    params: [
      { name: 'id', type: 'string' },
      { name: 'user', type: 'string' }
    ]
  }
}

// The envelope's deviceId addresses the request, so it wins over a same-named
// key smuggled into params. Worker-scoped requests (deviceId null) keep the
// caller's key, which is how provisioning names the device it updates.
function _addressed (params, key, deviceId) {
  return deviceId ? { ...params, [key]: deviceId } : { ...params }
}

function _deviceIdList (ids) {
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
    throw new Error('ERR_PARAM_TYPE: deviceIds must be an array of strings')
  }
  if (ids.length > MAX_DEVICE_IDS) throw new Error(`ERR_PARAM_RANGE: deviceIds above max ${MAX_DEVICE_IDS}`)
  return ids
}

function telemetryBuiltin (services, type) {
  if (!services) return null
  const entry = Object.hasOwn(TELEMETRY_BUILTINS, type) ? TELEMETRY_BUILTINS[type] : null
  return entry && services[entry.service] ? entry : null
}

function commandBuiltin (services, command) {
  if (!services) return null
  const entry = Object.hasOwn(COMMAND_BUILTINS, command) ? COMMAND_BUILTINS[command] : null
  return entry && services[entry.service] ? entry : null
}

/**
 * Returns the contract to publish: the plugin contract plus one command
 * entry per active built-in. The input contract is not mutated; without
 * services (or when every built-in is inactive) it is returned as-is.
 */
function mergeBuiltinCommands (contract, services) {
  if (!services) return contract

  const extra = Object.keys(COMMAND_BUILTINS)
    .filter((name) => commandBuiltin(services, name))
    .map((name) => COMMAND_CONTRACT_ENTRIES[name])
  if (!extra.length) return contract

  const copy = JSON.parse(JSON.stringify(contract))
  copy.capabilities.commands = [...(copy.capabilities.commands || []), ...extra]
  return copy
}

// Declared params of an active built-in command, for the runtime's param
// validation (the same list the capability payload publishes).
function builtinCommandParams (command) {
  return Object.hasOwn(COMMAND_CONTRACT_ENTRIES, command) ? COMMAND_CONTRACT_ENTRIES[command].params : null
}

module.exports = { telemetryBuiltin, commandBuiltin, mergeBuiltinCommands, builtinCommandParams, MAX_DEVICE_IDS }
