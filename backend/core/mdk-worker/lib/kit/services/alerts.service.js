'use strict'

const debug = require('debug')('mdk:alerts')
const { v4: uuidv4 } = require('uuid')
const utilsStore = require('@tetherto/hp-svc-facs-store/utils')

const createAlert = ({
  name,
  code,
  description,
  severity,
  createdAt,
  uuid = uuidv4(),
  message = undefined
}) => {
  return {
    name,
    code,
    description,
    severity,
    createdAt,
    uuid,
    message
  }
}

const updateExistingAlerts = (alerts, alertsPrev) => {
  if (!Array.isArray(alertsPrev)) return
  alerts.forEach(alert => {
    const alertExists = alertsPrev.find(val => val.name === alert.name && val.description === alert.description && val.message === alert.message)
    alert.createdAt = alertExists?.createdAt ?? alert.createdAt
    alert.uuid = alertExists?.uuid ?? alert.uuid
  })
}

const getErrorsFromSnap = (snap) => {
  if (!snap) return null
  if (!snap.raw_errors) return null
  return snap.raw_errors
}

/**
 * Alert evaluation + persistence. `lib` is the alerts spec module
 * ({ specs: { <specTag>: { <alertKey>: { valid, probe } } } }) passed in
 * directly — no loadLib indirection. `listDevices()` must return
 * [{ id, last }] for saveAlerts; processThingAlerts takes one device record
 * ({ id, type, info, last }).
 */
class AlertsService {
  constructor ({ logs, lib, conf, specTags, listDevices }) {
    if (!logs) throw new Error('ERR_ALERTS_LOGS_REQUIRED')
    this.logs = logs
    this.lib = lib || null
    this.conf = conf || {}
    this.specTags = specTags || []
    this.listDevices = listDevices || (() => [])
  }

  async saveAlerts () {
    const log = await this.logs.getBeeTimeLog('thing-alerts', 0, true)
    for (const dev of this.listDevices()) {
      if (dev.last?.alerts) {
        try {
          await this._storeThgAlertsToDb(dev.id, log, dev.last.alerts)
        } catch (error) {
          debug('ERR_STORE_ALERTS_TO_DB thg:%s %s', dev.id, error.message)
        }
      }
    }
    await this.logs.releaseBeeTimeLog(log)
  }

  async _storeThgAlertsToDb (thingId, log, alerts = []) {
    if (!Array.isArray(alerts)) {
      return
    }
    // createdAt and uuid can come from the device (a vendor timestamp passed
    // through), so they are keys an attacker may choose: group into
    // null-prototype objects (a `__proto__` key stays an ordinary key) and
    // skip an alert whose createdAt is not a timestamp, which is also what
    // convIntToBin needs below.
    const groupedAlerts = Object.create(null)
    for (const alert of alerts) {
      if (!alert || typeof alert !== 'object') continue
      const createdAt = Number(alert.createdAt)
      if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
        debug('ERR_ALERT_CREATED_AT_INVALID thg:%s', thingId)
        continue
      }
      groupedAlerts[createdAt] ??= Object.create(null)
      groupedAlerts[createdAt][alert.uuid] = { ...alert, thingId }
    }

    const timestamps = Object.keys(groupedAlerts)

    for (const timestamp of timestamps) {
      const existingLogEntry = await log.get(utilsStore.convIntToBin(timestamp))
      const existingAlerts = existingLogEntry?.value ? JSON.parse(existingLogEntry.value.toString()) : {}

      const updatedAlerts = { ...existingAlerts, ...groupedAlerts[timestamp] }
      await log.put(
        utilsStore.convIntToBin(timestamp),
        Buffer.from(JSON.stringify(updatedAlerts))
      )
    }
  }

  processThingAlerts (thg) {
    if (!this.lib) {
      return null
    }

    let alertsFromConfig = this.conf.thing?.alerts
    const baseType = thg.type.split('-')[0]
    const thingConf = this.conf.thing?.[baseType]

    if (!alertsFromConfig) {
      return null
    }
    alertsFromConfig = alertsFromConfig[thg.type]

    if (!alertsFromConfig) {
      return null
    }

    const specs = this.lib.specs
    const snap = thg.last?.snap

    if (!snap) {
      const alert = createAlert({
        name: 'error_snap',
        code: 'error_snap',
        description: thg.last?.err || 'No snap',
        severity: 'medium',
        createdAt: Date.now()
      })
      updateExistingAlerts([alert], thg.last?.alerts)
      return [alert]
    }

    const acc = []

    const alertsContext = {
      conf: alertsFromConfig,
      info: thg.info,
      thingConf,
      id: thg.id
    }

    const errorsFromSnap = getErrorsFromSnap(snap)

    if (errorsFromSnap) {
      acc.push(...errorsFromSnap.map(error => {
        const alertConfig = alertsFromConfig[error.name]

        return createAlert({
          name: error.name,
          code: error.code,
          description: alertConfig?.description || 'unknown_error',
          severity: alertConfig?.severity || 'high',
          createdAt: error.timestamp || Date.now(),
          uuid: uuidv4(),
          message: error.message || undefined
        })
      }))
    }

    this.specTags.forEach(stype => {
      if (!specs[stype]) {
        return
      }

      const aks = Object.keys(specs[stype])

      aks.forEach(ak => {
        const check = specs[stype][ak]
        let at = null

        try {
          if (!check.valid(alertsContext, snap)) {
            return
          }

          at = check.probe(alertsContext, snap)
        } catch (e) {
          const alert = createAlert({
            name: ak,
            code: ak,
            description: e.message,
            severity: 'medium',
            createdAt: Date.now()
          })

          acc.push(alert)
        }

        if (at) {
          const alertConf = alertsFromConfig[ak]
          const alert = createAlert({
            name: alertConf?.name || ak,
            code: alertConf?.code || ak,
            description: alertConf?.description || ak,
            severity: alertConf?.severity || 'medium',
            createdAt: Date.now()
          })

          acc.push(alert)
        }
      })
    })

    updateExistingAlerts(acc, thg.last?.alerts)
    return acc.length ? acc : null
  }
}

module.exports = AlertsService
