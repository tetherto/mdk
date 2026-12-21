'use strict'

/**
 * Kernel Storage Layer
 *
 * Opens a Hyperbee via hp-svc-facs-store and creates named sub-databases
 * for each Kernel concern:
 * - registry: Worker Registry (workerId → worker mapping)
 * - deviceMetadata: the device metadata each Worker declared (workerId → schema and values)
 * - capabilities: Worker capability schemas (mdk-contract.json per worker).
 *   Opened as 'kernel-capabilities'; 'ork-capabilities' is the deprecated key
 *   (MDK-DEP-0001), read once to migrate and removed in 2.0.0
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
// MDK-DEP-0001: the deprecated key of the capabilities store, removed in 2.0.0.
const DEPRECATED_CAPABILITIES_KEY = 'ork-capabilities'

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
  const capabilities = db.sub('kernel-capabilities')
  const commandWal = db.sub('kernel-command-wal')
  const rbac = db.sub('kernel-rbac')
  const identity = db.sub('kernel-identity')
  const commandLog = db.sub('kernel-command-log')
  const actionAuthz = db.sub('kernel-action-authz')

  // MDK-DEP-0001: a Kernel upgraded from 0.x holds its contracts under
  // 'ork-capabilities'. They are copied once, in a single batch, so a crash
  // leaves 'kernel-capabilities' empty and the next start copies again. The
  // old key is never written: the release before the rename still starts on
  // it. An emptied 'kernel-capabilities' (every Worker terminated) copies
  // again; those entries are read only if their workerId registers again.
  if (!(await capabilities.peek())) {
    const batch = capabilities.batch()
    let copied = 0
    for await (const node of db.sub(DEPRECATED_CAPABILITIES_KEY).createReadStream()) {
      await batch.put(node.key, node.value)
      copied++
    }
    await batch.flush()
    if (copied > 0) {
      console.warn(`[mdk] MDK-DEP-0001: Kernel store key ${DEPRECATED_CAPABILITIES_KEY} is deprecated. Copied ${copied} entries to kernel-capabilities.`)
    }
  }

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
