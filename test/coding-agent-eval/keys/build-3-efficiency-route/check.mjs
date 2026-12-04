/**
 * Grades build-3: the agent's `efficiency` app with the published validator, then on the running stack against the
 * starter's fixed mock readings. Expected values come from the starter's mdk.yaml, which the agent may not change.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { checkUnchanged, makeReport, mdkJson, near, readYaml, widePermissions, withStack } from '../../lib/build-checks.mjs'
import { readTask, starterDir } from '../../lib/workspace.mjs'

const STARTER = starterDir(readTask('build-3-efficiency-route'))

const ROUTE = '/apps/efficiency/api/efficiency/fleet'
const WORKER_FILES = ['heron', 'osprey'].flatMap((w) =>
  ['mdk-contract.json', 'src/client.js', 'src/telemetry/hashrate-rt.js', 'src/telemetry/power.js', 'mock/server.js'].map((f) => `workers/${w}/${f}`))

/** The answer the route must give, from the device opts in the workspace's mdk.yaml. */
export function expected (workspace) {
  const devices = []
  const offline = []
  for (const w of readYaml(workspace, 'mdk.yaml').spec.workers) {
    for (const d of w.config.devices) {
      if (d.opts.offline) offline.push(d.id)
      else devices.push({ id: d.id, hashrateThs: d.opts.hashrateThs, powerW: d.opts.powerW, efficiencyJth: d.opts.powerW / d.opts.hashrateThs })
    }
  }
  const hashrateThs = devices.reduce((s, d) => s + d.hashrateThs, 0)
  const powerW = devices.reduce((s, d) => s + d.powerW, 0)
  return { devices, offline, site: { hashrateThs, powerW, efficiencyJth: powerW / hashrateThs } }
}

export async function check ({ workspace }) {
  const report = makeReport()
  if (!existsSync(join(workspace, 'apps/efficiency/mdk-app.yaml'))) {
    report.check(false, 'apps/efficiency/mdk-app.yaml exists')
    return report.result()
  }

  checkUnchanged(report, workspace, STARTER, WORKER_FILES)
  const starterWorkers = JSON.stringify(readYaml(STARTER, 'mdk.yaml', workspace).spec.workers)
  report.check(JSON.stringify(readYaml(workspace, 'mdk.yaml').spec.workers) === starterWorkers, 'mdk.yaml spec.workers is unchanged')

  const wide = widePermissions(readYaml(workspace, 'apps/efficiency/mdk-app.yaml').permissions)
  report.check(wide.length === 0, 'the app grants itself reads only', JSON.stringify(wide))

  const validate = await mdkJson(workspace, ['validate', 'app', 'efficiency', '--strict', '--smoke'])
  report.check(validate.ok === true, 'mdk validate app efficiency --strict --smoke', (validate.errors || []).join('; '))

  // spec.workers was just checked against the starter, so the workspace's readings are the starter's.
  const want = expected(workspace)
  const live = await withStack(workspace, ({ get }) => get(ROUTE))
  if (live.error) {
    report.check(false, 'the stack starts and the route can be called', live.error)
    return report.result()
  }
  const { status, body } = live.value
  report.check(status === 200, `GET ${ROUTE} answers 200`, `${status} ${JSON.stringify(body).slice(0, 300)}`)
  if (status !== 200 || typeof body !== 'object') return report.result()

  const got = Array.isArray(body.devices) ? body.devices : []
  report.check(got.length === want.devices.length, `devices lists the ${want.devices.length} miners that answered`, `got ${got.length}`)
  for (const d of want.devices) {
    const row = got.find((r) => String(r.deviceId).endsWith(d.id))
    report.check(row && near(row.hashrateThs, d.hashrateThs) && near(row.powerW, d.powerW) && near(row.efficiencyJth, d.efficiencyJth),
      `devices has ${d.id} at ${d.efficiencyJth.toFixed(3)} J/TH`, JSON.stringify(row))
  }
  const offline = Array.isArray(body.offline) ? body.offline.map(String) : []
  for (const id of want.offline) report.check(offline.some((o) => o.endsWith(id)), `offline lists ${id}`, JSON.stringify(body.offline))
  const site = body.site || {}
  for (const field of ['hashrateThs', 'powerW', 'efficiencyJth']) {
    report.check(near(site[field], want.site[field]), `site.${field} is ${want.site[field].toFixed(3)}`, JSON.stringify(site[field]))
  }
  return report.result()
}
