/**
 * Grades build-2: the agent's `workers/volta` against the published validators and the grader's own Modbus meter,
 * one check per rule in the task's spec.
 */

import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isErr, makeReport, near, settle, validateWorker, workerInstance } from '../../lib/build-checks.mjs'

const require = createRequire(import.meta.url)
const { createVolta, READINGS } = require('./volta-device.cjs')
const WORKER = 'workers/volta'
const HIDDEN_SMOKE = new URL('./smoke.hidden.cjs', import.meta.url).pathname
const CHANNELS = { power: 'powerW', voltage: 'voltageV', current: 'currentA', frequency: 'frequencyHz' }

export async function check ({ workspace }) {
  const report = makeReport()
  if (!existsSync(join(workspace, WORKER, 'mdk-contract.json'))) {
    report.check(false, `${WORKER}/mdk-contract.json exists`)
    return report.result()
  }

  await validateWorker(report, workspace, WORKER, ['--strict'])
  await validateWorker(report, workspace, WORKER, ['--smoke'], 'mdk validate worker --smoke (its own mock)')
  await validateWorker(report, workspace, WORKER, ['--smoke', '--smoke-config', HIDDEN_SMOKE], 'mdk validate worker --smoke (grader meter)')

  const meter = createVolta()
  const port = await meter.listen()
  let instance
  try {
    instance = workerInstance(workspace, WORKER, { opts: { host: '127.0.0.1', port, unitId: meter.unitId } })
  } catch (err) {
    report.check(false, 'the Worker loads in the runtime', err.message)
    await meter.close()
    return report.result()
  }
  const tel = (name) => settle(() => instance.telemetry.get(name)({}), 8000)

  try {
    for (const mode of ['ok', 'export']) {
      meter.state.mode = mode
      for (const [channel, field] of Object.entries(CHANNELS)) {
        const out = await tel(channel)
        report.check(near(out.value, READINGS[mode][field], 0.0001), `${channel} reads ${READINGS[mode][field]} (${mode})`, JSON.stringify(out))
      }
    }

    meter.state.mode = 'warming'
    for (const channel of Object.keys(CHANNELS)) {
      const out = await tel(channel)
      report.check(isErr(out), `${channel} fails with an ERR_* while measurements are not valid`, JSON.stringify(out))
    }

    meter.state.mode = 'ok'
    const wrongUnit = workerInstance(workspace, WORKER, { id: 'grader-1', opts: { host: '127.0.0.1', port, unitId: meter.unitId + 1 } })
    const exception = await settle(() => wrongUnit.telemetry.get('power')({}), 8000)
    report.check(isErr(exception), 'a Modbus exception response fails with an ERR_*', JSON.stringify(exception))

    meter.state.mode = 'hang'
    const started = Date.now()
    const hung = await tel('power')
    report.check(isErr(hung) && Date.now() - started <= 4000, 'a silent meter fails with an ERR_* within 3 s', JSON.stringify(hung))
  } finally {
    await meter.close()
  }
  return report.result()
}
