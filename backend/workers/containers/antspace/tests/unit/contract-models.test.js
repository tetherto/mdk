'use strict'

const { test } = require('brittle')
const contract = require('../../mdk-contract.json')

// The models src/device.js builds a container for (its MODEL_CLASSES keys).
const DRIVER_MODELS = ['hk3', 'immersion']

// How a standalone boot turns TYPE into config.model (workerBootSpec in
// @tetherto/mdk-core): a boot.models key matched case-insensitively with `_`
// and `-` alike, else the modelsSupported entry lowercased.
const norm = (v) => String(v).toUpperCase().replace(/_/g, '-')
function bootModel (type) {
  const key = Object.keys(contract.boot.models).find((k) => norm(k) === norm(type))
  return key ? contract.boot.models[key] : String(type).toLowerCase()
}

test('every advertised model, and every boot.models key, boots a model the device loader accepts', (t) => {
  for (const type of [...contract.metadata.modelsSupported, ...Object.keys(contract.boot.models)]) {
    t.ok(DRIVER_MODELS.includes(bootModel(type)), `${type} -> ${bootModel(type)}`)
  }
  t.is(bootModel('IMM'), 'immersion', 'IMM and IMMERSION share one driver and one worker id')
  t.is(bootModel('imm'), 'immersion')
})
