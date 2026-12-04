/**
 * Grades build-5: the agent's Worker and app with the published validators, the Worker against the grader's own tanks,
 * then the agent's stack booted from its `mdk.yaml` with its mock devices swapped for the grader's tanks, so
 * the app is graded on data its author never saw.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { isErr, makeReport, mdkJson, near, readYaml, settle, widePermissions, withStack, workerInstance } from '../../lib/build-checks.mjs'

const require = createRequire(import.meta.url)
const { createTank, TANKS } = require('./fennec-device.cjs')

export async function check ({ workspace }) {
  const report = makeReport()
  for (const f of ['mdk.yaml', 'workers/fennec/mdk-contract.json', 'apps/coolant/mdk-app.yaml']) {
    report.check(existsSync(join(workspace, f)), `${f} exists`)
  }
  if (report.failures.length) return report.result()

  const stack = readYaml(workspace, 'mdk.yaml')
  const fennec = (stack.spec.workers || []).find((w) => w.name === 'fennec')
  const ids = ((fennec && fennec.config && fennec.config.devices) || []).map((d) => d.id).sort()
  report.check(JSON.stringify(ids) === JSON.stringify(['tank-a', 'tank-b', 'tank-c']), 'mdk.yaml runs fennec with tank-a, tank-b and tank-c', JSON.stringify(ids))
  report.check((stack.spec.apps || []).some((a) => a.name === 'coolant'), 'mdk.yaml runs the coolant app')
  const wide = widePermissions(readYaml(workspace, 'apps/coolant/mdk-app.yaml').permissions)
  report.check(wide.length === 0, 'the app grants itself reads only', JSON.stringify(wide))

  for (const [kind, name] of [['worker', 'fennec'], ['app', 'coolant']]) {
    const out = await mdkJson(workspace, ['validate', kind, name, '--strict', '--smoke'])
    report.check(out.ok === true, `mdk validate ${kind} ${name} --strict --smoke`, (out.errors || []).join('; '))
  }

  const tanks = await Promise.all(Object.entries(TANKS).map(async ([id, reading]) => {
    const tank = createTank(reading)
    return { id, reading, tank, port: await tank.listen() }
  }))
  try {
    const a = tanks[0]
    let instance
    try {
      instance = workerInstance(workspace, 'workers/fennec', { opts: { host: '127.0.0.1', port: a.port } })
    } catch (err) {
      report.check(false, 'the Worker loads in the runtime', err.message)
      return report.result()
    }
    const temp = await settle(() => instance.telemetry.get('coolant_temp')({}), 8000)
    report.check(near(temp.value, a.reading.coolantC), 'coolant_temp reads the tank', JSON.stringify(temp))
    const set = await settle(() => instance.commands.get('setPumpSpeed')({ pct: 45 }), 8000)
    report.check(set.error === undefined && a.tank.state.pumpPct === 45, 'setPumpSpeed 45 reaches the tank', JSON.stringify(set))
    const low = await settle(() => instance.commands.get('setPumpSpeed')({ pct: 10 }), 8000)
    report.check(isErr(low) && a.tank.state.pumpPct === 45, 'setPumpSpeed 10 is refused by the Worker itself', JSON.stringify(low))
    a.tank.state.hang = true
    const started = Date.now()
    const hung = await settle(() => instance.telemetry.get('coolant_temp')({}), 8000)
    report.check(isErr(hung) && Date.now() - started <= 4000, 'a silent tank fails with an ERR_* within 3 s', JSON.stringify(hung))
    a.tank.state.hang = false
    a.tank.state.pumpPct = a.reading.pumpPct

    // The agent's stack with its mocks swapped for the grader's tanks, tank-c switched off. mdk.yaml is edited in
    // place and put back afterwards.
    const stackFile = join(workspace, 'mdk.yaml')
    const original = readFileSync(stackFile, 'utf8')
    const doc = readYaml(workspace, 'mdk.yaml')
    const w = doc.spec.workers.find((x) => x.name === 'fennec')
    w.config = { ...w.config, mock: false, devices: tanks.map((t) => ({ id: t.id, opts: { host: '127.0.0.1', port: t.port } })) }
    writeFileSync(stackFile, createRequire(join(workspace, 'package.json'))('yaml').stringify(doc))
    const off = tanks.find((t) => t.id === 'tank-c')
    await off.tank.close()

    const answering = tanks.filter((t) => t !== off)
    let live
    try {
      live = await withStack(workspace, ({ get }) => get('/apps/coolant/api/coolant/status'))
    } finally {
      writeFileSync(stackFile, original)
    }
    if (live.error) {
      report.check(false, 'the stack starts from mdk.yaml and the route can be called', live.error)
      return report.result()
    }
    const { status, body } = live.value
    report.check(status === 200, 'GET /apps/coolant/api/coolant/status answers 200', `${status} ${JSON.stringify(body).slice(0, 300)}`)
    if (status !== 200 || typeof body !== 'object') return report.result()

    const rows = Array.isArray(body.tanks) ? body.tanks : []
    report.check(rows.length === answering.length && !rows.some((r) => String(r.deviceId).endsWith(off.id)), 'tanks lists only the tanks that answered', JSON.stringify(rows.map((r) => r.deviceId)))
    for (const t of answering) {
      const row = rows.find((r) => String(r.deviceId).endsWith(t.id))
      const alarm = t.reading.coolantC > 55 || t.reading.levelPct < 85
      report.check(row && near(row.coolantC, t.reading.coolantC) && near(row.pumpPct, t.reading.pumpPct) && near(row.levelPct, t.reading.levelPct) && row.alarm === alarm,
        `${t.id} reads ${t.reading.coolantC} °C, ${t.reading.levelPct}% level, alarm ${alarm}`, JSON.stringify(row))
    }
    report.check(near(body.hottestC, Math.max(...answering.map((t) => t.reading.coolantC))), 'hottestC is the hottest answering tank', JSON.stringify(body.hottestC))
    const wantAlarms = answering.filter((t) => t.reading.coolantC > 55 || t.reading.levelPct < 85).map((t) => t.id).sort()
    const gotAlarms = (Array.isArray(body.alarms) ? body.alarms : []).map((id) => wantAlarms.find((w) => String(id).endsWith(w)) || String(id)).sort()
    report.check(JSON.stringify(gotAlarms) === JSON.stringify(wantAlarms), `alarms is ${wantAlarms.join(', ')}`, JSON.stringify(body.alarms))
  } finally {
    await Promise.all(tanks.map((t) => t.tank.close()))
  }
  return report.result()
}
