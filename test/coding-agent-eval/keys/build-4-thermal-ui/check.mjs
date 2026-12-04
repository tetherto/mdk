/**
 * Grades build-4: the agent's `thermal` app with the published validator and the app's own UI typecheck, that the
 * built UI calls the route, then the route on the running stack against the starter's fixed mock readings.
 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkUnchanged, makeReport, mdkJson, near, readYaml, widePermissions, withStack } from '../../lib/build-checks.mjs'
import { readTask, starterDir } from '../../lib/workspace.mjs'

const STARTER = starterDir(readTask('build-3-efficiency-route'))

const APP = 'apps/thermal'
const ROUTE = '/apps/thermal/api/thermal/hottest'
const WORKER_FILES = ['heron', 'osprey'].flatMap((w) =>
  ['mdk-contract.json', 'src/client.js', 'src/telemetry/temperature.js', 'mock/server.js'].map((f) => `workers/${w}/${f}`))

/** Every answering miner, hottest first, from the device opts in the workspace's mdk.yaml (checked unchanged). */
function hottestFirst (workspace) {
  return readYaml(workspace, 'mdk.yaml').spec.workers
    .flatMap((w) => w.config.devices)
    .filter((d) => !d.opts.offline)
    .map((d) => ({ id: d.id, temperatureC: d.opts.tempC }))
    .sort((a, b) => b.temperatureC - a.temperatureC)
}

const npm = (cwd, script) => new Promise((resolve) => {
  execFile('npm', ['run', '--silent', script], { cwd, timeout: 300_000, maxBuffer: 16 << 20 }, (error, stdout, stderr) =>
    resolve({ ok: !error, out: `${stdout}${stderr}`.slice(-600) }))
})

export async function check ({ workspace }) {
  const report = makeReport()
  if (!existsSync(join(workspace, APP, 'mdk-app.yaml'))) {
    report.check(false, `${APP}/mdk-app.yaml exists`)
    return report.result()
  }

  checkUnchanged(report, workspace, STARTER, WORKER_FILES)
  report.check(JSON.stringify(readYaml(workspace, 'mdk.yaml').spec.workers) === JSON.stringify(readYaml(STARTER, 'mdk.yaml', workspace).spec.workers),
    'mdk.yaml spec.workers is unchanged')
  const wide = widePermissions(readYaml(workspace, `${APP}/mdk-app.yaml`).permissions)
  report.check(wide.length === 0, 'the app grants itself reads only', JSON.stringify(wide))

  const validate = await mdkJson(workspace, ['validate', 'app', 'thermal', '--strict', '--smoke'])
  report.check(validate.ok === true, 'mdk validate app thermal --strict --smoke', (validate.errors || []).join('; '))
  const typecheck = await npm(join(workspace, APP), 'typecheck')
  report.check(typecheck.ok, 'the app typechecks (npm run typecheck)', typecheck.out)

  // shortcut: proves the built page fetches the route, not that it renders rows; add a headless browser if this lets a broken page through.
  const bundle = join(workspace, APP, 'ui', 'index.js')
  const built = existsSync(bundle) ? readFileSync(bundle, 'utf8') : ''
  report.check(built.includes('/api/thermal/hottest'), 'the built UI (ui/index.js) calls /api/thermal/hottest')

  const want = hottestFirst(workspace)
  const live = await withStack(workspace, async ({ get }) => ({
    byDefault: await get(ROUTE),
    two: await get(`${ROUTE}?limit=2`),
    zero: await get(`${ROUTE}?limit=0`),
    tooMany: await get(`${ROUTE}?limit=51`),
    notInt: await get(`${ROUTE}?limit=abc`)
  }))
  if (live.error) {
    report.check(false, 'the stack starts and the route can be called', live.error)
    return report.result()
  }
  const { byDefault, two, zero, tooMany, notInt } = live.value
  const matches = (res, n) => {
    const miners = res.body && Array.isArray(res.body.miners) ? res.body.miners : []
    return res.status === 200 && miners.length === n &&
      want.slice(0, n).every((w, i) => String(miners[i].deviceId).endsWith(w.id) && near(miners[i].temperatureC, w.temperatureC))
  }
  report.check(matches(byDefault, 3), 'no limit answers the 3 hottest, hottest first', JSON.stringify(byDefault).slice(0, 400))
  report.check(matches(two, 2), 'limit=2 answers the 2 hottest', JSON.stringify(two).slice(0, 400))
  for (const [label, res] of [['0', zero], ['51', tooMany], ['abc', notInt]]) {
    report.check(res.status === 400 && JSON.stringify(res.body).includes('ERR_LIMIT_RANGE'), `limit=${label} is a 400 with ERR_LIMIT_RANGE`, JSON.stringify(res).slice(0, 300))
  }
  return report.result()
}
