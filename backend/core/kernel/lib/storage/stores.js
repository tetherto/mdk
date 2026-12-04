'use strict'

/**
 * Kernel Storage Layer
 *
 * Opens a Hyperbee via hp-svc-facs-store and creates named sub-databases
 * for each Kernel concern:
 * - registry: Worker Registry (workerId → worker mapping)
 * - deviceMetadata: the device metadata each Worker declared (workerId → schema and values)
 * - capabilities: Worker capability schemas (mdk-contract.json per worker)
 * - commandWal: Write-Ahead Log for Command State Machine
 * - rbac: the spec.rbac in force and its apply history (@tetherto/mdk-rbac PolicyStore)
 * - identity: users, service accounts, signing keys and sessions (@tetherto/mdk-identity TokenIssuer)
 * - commandLog: write-command log (every command.request attempt and outcome)
 * - actionAuthz: per approval action, the principals spec.rbac allowed to push
 *   or approve it, re-checked against the policy in force when it executes
 *
 * Note: Telemetry storage is intentionally NOT here.
 * Workers own their own telemetry storage per HLD §4.3.1.
 *
 * Usage pattern (from hp-svc-facs-store):
 *   const bee = await storeFactory.getBee({ name: 'dbname' }, { keyEncoding: 'utf-8' })
 *   await bee.ready()
 *   const sub = bee.sub('namespace')
 */

const MAIN_DB = 'kernel-db'
const ACTION_APPROVER_DB = 'action-approver'

/**
 * Create and return all Kernel Hyperbee stores
 * @param {object} storeFactory - The hp-svc-facs-store instance (this.store_s0)
 * @returns {object} Named stores with a close() method
 */
async function createStores (storeFactory) {
  const db = storeFactory.getBee(
    { name: MAIN_DB },
    { keyEncoding: 'utf-8' }
  )
  await db.ready()

  const registry = db.sub('kernel-registry')
  const deviceMetadata = db.sub('kernel-device-metadata')
  const capabilities = db.sub('ork-capabilities')
  const commandWal = db.sub('kernel-command-wal')
  const rbac = db.sub('kernel-rbac')
  const identity = db.sub('kernel-identity')
  const commandLog = db.sub('kernel-command-log')
  const actionAuthz = db.sub('kernel-action-authz')

  const actionApproverDb = storeFactory.getBee(
    { name: ACTION_APPROVER_DB }
  )
  await actionApproverDb.ready()

  return {
    db,
    registry,
    deviceMetadata,
    capabilities,
    commandWal,
    rbac,
    identity,
    commandLog,
    actionAuthz,
    actionApprover: actionApproverDb,

    async close () {
      await db.close()
      await actionApproverDb.close()
    }
  }
}

module.exports = { createStores, MAIN_DB }
