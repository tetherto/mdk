/**
 * Grades build-1: the agent's `workers/kestrel` against the published validators and the grader's own Kestrel device,
 * one check per rule in the task's spec.
 */

import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isErr, makeReport, near, settle, validateWorker, workerInstance } from '../../lib/build-checks.mjs'

const require = createRequire(import.meta.url)
const { createKestrel, STATS } = require('./kestrel-device.cjs')
const WORKER = 'workers/kestrel'
const HIDDEN_SMOKE = new URL('./smoke.hidden.cjs', import.meta.url).pathname

export async function check ({ workspace }) {
  const report = makeReport()
  if (!existsSync(join(workspace, WORKER, 'mdk-contract.json'))) {
    report.check(false, `${WORKER}/mdk-contract.json exists`)
    return report.result()
  }

  await validateWorker(report, workspace, WORKER, ['--strict'])
  await validateWorker(report, workspace, WORKER, ['--smoke'], 'mdk validate worker --smoke (its own mock)')
  await validateWorker(report, workspace, WORKER, ['--smoke', '--smoke-config', HIDDEN_SMOKE], 'mdk validate worker --smoke (grader device)')

  const device = createKestrel()
  const port = await device.listen()
  let instance
  try {
    instance = workerInstance(workspace, WORKER, { opts: { host: '127.0.0.1', port }, env: { KESTREL_KEY: device.key } })
  } catch (err) {
    report.check(false, 'the Worker loads in the runtime', err.message)
    await device.close()
    return report.result()
  }
  const tel = (name) => settle(() => instance.telemetry.get(name)({}), 8000)
  const cmd = (name, params) => settle(() => instance.commands.get(name)(params), 8000)

  try {
    const hashrate = await tel('hashrate_rt')
    report.check(near(hashrate.value, STATS.rate_ghs / 1000), 'hashrate_rt converts GH/s to TH/s', JSON.stringify(hashrate))
    const temp = await tel('temperature')
    report.check(temp.value === Math.max(...STATS.chips_c), 'temperature is the hottest chip', JSON.stringify(temp))
    const fan = await tel('fan_speed')
    report.check(fan.value === Math.min(...STATS.fans_rpm), 'fan_speed is the slowest fan', JSON.stringify(fan))
    const mode = await tel('power_mode')
    report.check(mode.value === 'normal', "power_mode maps 'std' to 'normal'", JSON.stringify(mode))

    const set = await cmd('setPowerMode', { mode: 'high' })
    report.check(set.error === undefined && device.state.profile === 'max', "setPowerMode 'high' sets profile 'max'", JSON.stringify(set))
    const after = await tel('power_mode')
    report.check(after.value === 'high', 'power_mode reads back the new mode', JSON.stringify(after))
    const bad = await cmd('setPowerMode', { mode: 'turbo' })
    report.check(isErr(bad) && device.state.profile === 'max', 'setPowerMode rejects an unknown mode with an ERR_*', JSON.stringify(bad))

    const reboot = await cmd('reboot', {})
    report.check(reboot.error === undefined && device.state.restarts === 1, 'reboot restarts the miner', JSON.stringify(reboot))

    device.state.mode = 'partial'
    for (const name of ['hashrate_rt', 'temperature']) {
      const out = await tel(name)
      report.check(isErr(out), `${name} fails with an ERR_* while the miner omits it, never a made-up value`, JSON.stringify(out))
    }
    const fanPartial = await tel('fan_speed')
    report.check(fanPartial.value === Math.min(...STATS.fans_rpm), 'fan_speed still reads while hashboards initialise', JSON.stringify(fanPartial))

    device.state.mode = 'old-firmware'
    const old = await tel('hashrate_rt')
    report.check(isErr(old, 'ERR_KESTREL_FIRMWARE_UNSUPPORTED'), 'old firmware reports ERR_KESTREL_FIRMWARE_UNSUPPORTED', JSON.stringify(old))

    device.state.mode = 'hang'
    const started = Date.now()
    const hung = await tel('hashrate_rt')
    report.check(isErr(hung) && Date.now() - started <= 6000, 'a silent miner fails with an ERR_* within 5 s', JSON.stringify(hung))

    device.state.mode = 'ok'
    const wrongKey = workerInstance(workspace, WORKER, { id: 'grader-1', opts: { host: '127.0.0.1', port }, env: { KESTREL_KEY: 'wrong' } })
    const denied = await settle(() => wrongKey.telemetry.get('hashrate_rt')({}), 8000)
    report.check(isErr(denied), 'a wrong key fails with an ERR_*', JSON.stringify(denied))
  } finally {
    await device.close()
  }
  return report.result()
}
