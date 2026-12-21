import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { evalGate } from '../scripts/release/eval-gate.mjs'

const PIN = {
  runsPerTask: 3,
  passOn: 2,
  deploy: { runsPerTask: 2, passOn: 2 },
  tiers: { frontier: { claude: { agentVersion: '2.1.308', model: 'm', effort: 'medium' } } },
  gate: { tier: 'frontier', agent: 'claude', fromMinor: '0.15', rc: { architecture: '8/10', build: '3/5', deploy: '8/8', scoredReleases: 2 } }
}
const PINNED = { tier: 'frontier', agent: 'claude', agentVersion: '2.1.308', model: 'm', effort: 'medium', runsPerTask: 3, passOn: 2, deploy: { runsPerTask: 2, passOn: 2 } }

// scores: { minor: [architecture, build, deployOrExtra, overrides] }
function repo (scores = {}, { pin = PIN } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'eval-gate-'))
  const dir = join(cwd, 'test/coding-agent-eval')
  mkdirSync(dir, { recursive: true })
  if (pin) writeFileSync(join(dir, 'pin.json'), typeof pin === 'string' ? pin : JSON.stringify(pin))
  for (const [minor, spec] of Object.entries(scores)) {
    const [architecture, build, third = '8/8', fourth = {}] = spec
    const [deploy, extra] = typeof third === 'string' ? [third, fourth] : ['8/8', third]
    mkdirSync(join(dir, 'results', minor), { recursive: true })
    const card = typeof extra === 'string' ? extra : JSON.stringify({ architecture, build, deploy, taskSet: 't1', pin: PINNED, ...extra })
    writeFileSync(join(dir, 'results', minor, 'scorecard.json'), card)
  }
  return cwd
}

test('before fromMinor nothing is required', () => {
  assert.deepEqual(evalGate('0.14.0', repo()), [])
})

test('a new minor needs the previous minor scored, whatever its score', () => {
  assert.match(evalGate('0.15.0', repo()).join(), /0\.14 has no coding-agent eval results/)
  assert.match(evalGate('0.15.3', repo()).join(), /0\.14 has no/)
  assert.deepEqual(evalGate('0.15.0', repo({ 0.14: ['2/10', '1/5', '0/8'] })), [])
})

test('an RC needs two scorecards on the current pin and task set, the latest at the pass rates', () => {
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.15: ['9/10', '4/5'] })).join(), /1 scored release/)
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['9/10', '4/5'], 0.15: ['7/10', '4/5'] })).join(), /needs 8\/10, 3\/5, and 8\/8/)
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['9/10', '4/5'], 0.15: ['9/10', '4/5', '7/8'] })).join(), /deploy 7\/8.*needs 8\/10, 3\/5, and 8\/8/)
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['9/10', '4/5'], 0.15: ['9/10', '4/5', '0/8'] })).join(), /deploy 0\/8/)
  assert.deepEqual(evalGate('1.0.0-rc.1', repo({ 0.14: ['2/10', '1/5', '0/8'], 0.15: ['8/10', '3/5', '8/8'] })), [])
  assert.deepEqual(evalGate('1.0.0', repo({ 0.14: ['2/10', '1/5', '0/8'], 0.15: ['8/10', '3/5', '8/8'] })), [])
})

test('only like-for-like scorecards count toward the RC trend', () => {
  const otherModel = { pin: { ...PINNED, model: 'old' } }
  const otherAgent = { pin: { ...PINNED, agentVersion: '2.0.0' } }
  const otherTasks = { taskSet: 't0' }
  for (const extra of [otherModel, otherAgent, otherTasks]) {
    assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['9/10', '4/5', extra], 0.15: ['9/10', '4/5'] })).join(), /1 scored release/)
  }
})

test('the RC bar is a pass rate, so a bigger task set cannot pass on the count alone', () => {
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['12/14', '4/5'], 0.15: ['8/14', '4/5'] })).join(), /latest score/)
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['9/10', '4/5', '8/10'], 0.15: ['9/10', '4/5', '8/10'] })).join(), /deploy 8\/10/)
})

test('the latest scorecard is the highest minor; non-minor folders are ignored', () => {
  assert.deepEqual(evalGate('1.0.0-rc.1', repo({ 0.9: ['2/10', '0/5'], '0.10': ['9/10', '4/5'], 0.15: ['9/10', '4/5'], '0.15-rerun': ['0/10', '0/5'] })), [])
})

test('a broken scorecard or pin.json is a problem line, never a throw', () => {
  assert.match(evalGate('0.15.0', repo({ 0.14: [0, 0, '{ truncated'] })).join(), /scorecard\.json\tunreadable/)
  assert.match(evalGate('0.15.0', repo({}, { pin: null })).join(), /pin\.json\tunreadable/)
  assert.match(evalGate('0.15.0', repo({}, { pin: { ...PIN, gate: { ...PIN.gate, tier: 'nope' } } })).join(), /pin\.json\tunreadable/)
})

test('a bad threshold, a missing gate field or a missing eval is a problem, not a silent pass', () => {
  for (const gate of [
    { ...PIN.gate, rc: { ...PIN.gate.rc, architecture: 0.8 } },
    { ...PIN.gate, rc: { ...PIN.gate.rc, deploy: undefined } },
    { ...PIN.gate, fromMinor: '0.15.0' },
    { ...PIN.gate, rc: undefined }
  ]) {
    assert.match(evalGate('1.0.0-rc.1', repo({}, { pin: { ...PIN, gate } })).join(), /pin\.json\tunreadable/)
  }
  assert.match(evalGate('1.0.0-rc.1', repo({}, { pin: { ...PIN, deploy: { runsPerTask: 2, passOn: 3 } } })).join(), /pin\.json\tunreadable/)
  assert.match(evalGate('0.20.0', mkdtempSync(join(tmpdir(), 'eval-gate-'))).join(), /pin\.json\tunreadable/)
})

test('shortened run counts do not satisfy minor or RC gates', () => {
  const short = { pin: { ...PINNED, runsPerTask: 1, passOn: 1 } }
  assert.match(evalGate('0.15.0', repo({ 0.14: ['9/10', '4/5', short] })).join(), /runsPerTask=1/)
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['9/10', '4/5', short], 0.15: ['9/10', '4/5'] })).join(), /1 scored release/)
  const shortDeploy = { pin: { ...PINNED, deploy: { runsPerTask: 1, passOn: 1 } } }
  assert.match(evalGate('0.15.0', repo({ 0.14: ['9/10', '4/5', shortDeploy] })).join(), /deploy=1\/1/)
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['9/10', '4/5', shortDeploy], 0.15: ['9/10', '4/5'] })).join(), /1 scored release/)
})

test('malformed scores, missing taskSet, and impossible passOn fail closed', () => {
  assert.match(evalGate('0.15.0', repo({ 0.14: ['?/10', '4/5'] })).join(), /scorecard\.json\tunreadable/)
  assert.match(evalGate('0.15.0', repo({ 0.14: ['9/10', '4/5', '?/8'] })).join(), /scorecard\.json\tunreadable/)
  assert.match(evalGate('0.15.0', repo({ 0.14: ['9/10', '4/5', { taskSet: '' }] })).join(), /scorecard\.json\tunreadable/)
  assert.match(evalGate('1.0.0-rc.1', repo({}, { pin: { ...PIN, passOn: 4 } })).join(), /pin\.json\tunreadable/)
  assert.match(evalGate('1.0.0-rc.1', repo({ 0.14: ['9/10', '4/5'], 0.15: ['1/1', '1/1', '4/4'] })).join(), /1\/1.*8\/10, 3\/5, and 8\/8/)
})
