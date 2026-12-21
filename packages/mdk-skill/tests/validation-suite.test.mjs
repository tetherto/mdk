import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  parseTestLog,
  parseGaps,
  compareVersions,
  phaseCounts,
  summarizeAudit,
  auditLabel,
  licenseTally,
  nonRegistryResolved,
  installScripts,
  lockDiff,
  unpinnedActions,
  summarizeBenchmark,
  sectionStatuses,
  autoFollowUps,
  renderReport,
  licenseAllowed,
  toolOutcome,
  suiteResults,
  mergeTestWorkspaces,
  productionTreeState
} from '../src/skills/mdk-validation-suite/scripts/lib.mjs'

const SCRIPTS = fileURLToPath(new URL('../src/skills/mdk-validation-suite/scripts/', import.meta.url))
const REPO = fileURLToPath(new URL('../../../', import.meta.url))

function tmpdir () {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-validation-test-'))
}

describe('parseTestLog', () => {
  it('splits brittle suites into unit and integration by the npm script that ran them', () => {
    const log = [
      '> @tetherto/mdk-kernel@0.15.0 test:unit',
      '> NODE_ENV=test brittle tests/unit/*.js',
      '# tests = 274/274 pass',
      '> @tetherto/mdk-kernel@0.15.0 test:integration',
      '> NODE_ENV=test brittle tests/integration/*.js',
      '# tests = 115/117 pass'
    ].join('\n')
    const p = parseTestLog(log)
    assert.deepEqual(p.totals, { passed: 389, total: 391, failed: 2 })
    assert.deepEqual(phaseCounts(p, 'unit'), { passed: 274, total: 274 })
    assert.deepEqual(phaseCounts(p, 'integration'), { passed: 115, total: 117 })
  })

  it('reads node:test totals', () => {
    const p = parseTestLog('✔ a\nℹ tests 82\nℹ suites 3\nℹ pass 81\nℹ fail 1\n')
    assert.deepEqual(p.totals, { passed: 81, total: 82, failed: 1 })
    assert.equal(phaseCounts(p, 'integration'), null)
  })

  it('reads vitest summaries through turbo prefixes and colour codes', () => {
    const log = [
      '@tetherto/mdk-ui-foundation:test: \u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m335 passed\u001b[39m\u001b[22m\u001b[90m (335)\u001b[39m',
      '@tetherto/mdk-react-adapter:test: \u001b[2m      Tests \u001b[22m \u001b[1m\u001b[31m5 failed\u001b[39m\u001b[22m\u001b[2m | \u001b[22m\u001b[1m\u001b[32m334 passed\u001b[39m\u001b[22m\u001b[90m (339)\u001b[39m',
      '      Tests  986 passed (986)'
    ].join('\n')
    const p = parseTestLog(log)
    assert.deepEqual(p.suites.map((s) => [s.package, s.passed, s.total, s.failed]), [
      ['@tetherto/mdk-ui-foundation', 335, 335, 0],
      ['@tetherto/mdk-react-adapter', 334, 339, 5],
      [null, 986, 986, 0]
    ])
    assert.deepEqual(p.unparsed, [])
  })

  it('reads vitest summaries with skipped counts in any position', () => {
    const p = parseTestLog('      Tests  3 skipped (3)\n      Tests  1 failed | 4 passed | 2 skipped (7)\n')
    assert.deepEqual(p.suites.map((s) => [s.passed, s.total, s.failed]), [[0, 3, 0], [4, 7, 1]])
    assert.deepEqual(p.unparsed, [])
  })

  it('records summary lines it cannot parse instead of dropping them', () => {
    const p = parseTestLog('      Tests  4 passed | 1 flaky (5)\nℹ tests 3\n')
    assert.deepEqual(p.suites, [])
    assert.equal(p.unparsed.length, 2)
    assert.equal(parseGaps({ exitCode: 0, parsed: p }).length, 3)
  })

  it('flags a clean exit with no suites, and nothing for a fully parsed log', () => {
    assert.deepEqual(parseGaps({ exitCode: 0, parsed: parseTestLog('all good\n') }), ['exit 0 but no test summary found in the log'])
    assert.deepEqual(parseGaps({ exitCode: 0, parsed: parseTestLog('# tests = 2/2 pass\n') }), [])
  })
})

describe('compareVersions', () => {
  it('follows semver precedence, prereleases below their release', () => {
    const ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.10.0', '2.0.0']
    assert.deepEqual([...ordered].reverse().sort(compareVersions), ordered)
    assert.ok(compareVersions('1.0.0-beta.1', '1.0.0') < 0)
    assert.equal(compareVersions('1.0.0+build.5', '1.0.0'), 0)
  })
})

describe('npm audit', () => {
  const audit = {
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high: 0, critical: 0, total: 1 }, dependencies: { total: 664 } },
    vulnerabilities: {
      terser: {
        severity: 'moderate',
        isDirect: true,
        range: '5.0.0 - 5.51.2',
        fixAvailable: true,
        via: [{ title: 'Input sourcemap sourcesContent leaks', url: 'https://github.com/advisories/GHSA-6jpm-p5cq-9q44', severity: 'moderate' }]
      }
    }
  }

  it('summarizes counts and advisories', () => {
    const s = summarizeAudit(audit)
    assert.equal(s.total, 1)
    assert.equal(s.dependencies, 664)
    assert.equal(s.findings[0].advisories[0].url, 'https://github.com/advisories/GHSA-6jpm-p5cq-9q44')
    assert.equal(auditLabel(s), '1 moderate')
    assert.equal(auditLabel(summarizeAudit({ metadata: { vulnerabilities: { total: 0 } } })), '0 vulnerabilities')
  })

  it('reports an npm error instead of a clean result', () => {
    assert.match(auditLabel(summarizeAudit({ error: { code: 'ENOLOCK', summary: 'no lockfile' } })), /error: no lockfile/)
  })

  it('never calls an unchecked or errored production tree clean', () => {
    const clean = { total: 0, counts: {}, findings: [] }
    const dirty = summarizeAudit(audit)
    const err = { error: 'ENOTFOUND registry' }
    const states = productionTreeState([
      { cwd: '.', production: false, summary: clean },
      { cwd: '.', production: true, summary: clean },
      { cwd: 'ui', production: false, summary: dirty },
      { cwd: 'ui', production: true, summary: err },
      { cwd: 'examples/a', production: false, summary: clean },
      { cwd: 'examples/b', production: false, summary: dirty },
      { cwd: 'examples/c', production: false, summary: err }
    ])
    assert.deepEqual(states.map((s) => `${s.cwd}:${s.state}`), ['.:clean', 'ui:errored', 'examples/a:clean', 'examples/b:unchecked', 'examples/c:errored'])
    const md = renderReport({ date: '2026-12-03', deps: { audits: [{ cwd: 'ui', command: 'npm audit --json', production: false, summary: dirty }, { cwd: 'ui', command: 'npm audit --omit=dev --json', production: true, summary: err }] } })
    assert.doesNotMatch(md, /Production trees are clean/)
    assert.match(md, /audit \*\*errored\*\* for `ui`/)
  })

  it('fails on a moderate in production, warns on a dev-only one', () => {
    const s = summarizeAudit(audit)
    assert.equal(sectionStatuses({ deps: { audits: [{ cwd: 'ui', production: false, summary: s }] } }).vulnerabilities, 'warn')
    assert.equal(sectionStatuses({ deps: { audits: [{ cwd: 'ui', production: true, summary: s }] } }).vulnerabilities, 'fail')
  })
})

describe('lockfiles', () => {
  const lock = (packages) => ({ packages: { '': { name: 'root' }, ...packages } })
  const before = lock({
    'node_modules/jose': { version: '6.2.15', license: 'MIT' },
    'node_modules/undici': { version: '7.0.0', license: 'MIT' },
    'node_modules/vite': { version: '8.0.0', license: 'MIT', dev: true }
  })
  const after = lock({
    'node_modules/jose': { version: '6.2.13', license: 'MIT' },
    'node_modules/re2js': { version: '2.9.1', license: 'MIT', dev: true },
    'node_modules/vite': { version: '8.3.3', license: 'MIT', dev: true },
    'node_modules/font': { version: '5.3.0', license: 'OFL-1.1' },
    'node_modules/dual': { version: '1.0.0', license: '(AFL-2.1 OR BSD-3-Clause)' },
    'node_modules/native': { version: '1.0.0', license: 'MIT', hasInstallScript: true },
    'node_modules/vendor-worker': { version: '0.1.0', license: 'Apache-2.0', resolved: 'git+ssh://git@github.com/x/vendor-worker.git#0123456789abcdef0123456789abcdef01234567' },
    'packages/local': { version: '1.0.0', link: true }
  })

  it('diffs versions and flags downgrades', () => {
    const d = lockDiff(before, after)
    assert.deepEqual(d.added.map((a) => [a.name, a.production]).sort(), [['dual', true], ['font', true], ['native', true], ['re2js', false], ['vendor-worker', true]])
    assert.deepEqual(d.removed.map((r) => r.name), ['undici'])
    assert.deepEqual(d.changed.map((c) => c.name), ['jose', 'vite'])
    assert.deepEqual(d.downgrades.map((c) => c.name), ['jose'])
  })

  it('counts a move from a release to its prerelease as a downgrade', () => {
    const d = lockDiff(lock({ 'node_modules/x': { version: '1.0.0' } }), lock({ 'node_modules/x': { version: '1.0.0-beta.1' } }))
    assert.deepEqual(d.downgrades.map((c) => c.name), ['x'])
  })

  it('checks production licences against the allowlist, honouring OR expressions', () => {
    const t = licenseTally(after)
    assert.equal(t.packages, 5)
    assert.deepEqual(t.outside, ['font@5.3.0 (OFL-1.1)'])
  })

  it('ignores the empty placeholder npm writes for a file: override link target', () => {
    const t = licenseTally(lock({
      'node_modules/crypto-js': { resolved: 'node_modules/vendor/examples/lib/shim', link: true },
      'node_modules/vendor/examples/lib/shim': {},
      'node_modules/orphan': {}
    }))
    assert.deepEqual(t.outside, ['orphan (UNKNOWN)'], 'an empty entry nothing links to is still flagged')
  })

  it('accepts OFL-1.1 only for @fontsource scopes, and lists it as an exception', () => {
    const t = licenseTally(lock({
      'node_modules/@fontsource-variable/jetbrains-mono': { version: '5.3.0', license: 'OFL-1.1' },
      'node_modules/@fontsource/inter': { version: '5.2.0', license: 'OFL-1.1' },
      'node_modules/@fontsource/odd': { version: '1.0.0', license: 'GPL-3.0-only' },
      'node_modules/not-a-font': { version: '1.0.0', license: 'OFL-1.1' },
      'node_modules/@fontsource-evil/x': { version: '1.0.0', license: 'OFL-1.1' }
    }))
    assert.deepEqual(t.exceptions, [
      '@fontsource-variable/jetbrains-mono@5.3.0 (OFL-1.1), webfont',
      '@fontsource/inter@5.2.0 (OFL-1.1), webfont'
    ])
    assert.deepEqual(t.outside, [
      '@fontsource-evil/x@1.0.0 (OFL-1.1)',
      '@fontsource/odd@1.0.0 (GPL-3.0-only)',
      'not-a-font@1.0.0 (OFL-1.1)'
    ])
  })

  it('requires every AND branch of a licence expression, and any one OR branch', () => {
    assert.equal(licenseAllowed('MIT'), true)
    assert.equal(licenseAllowed('MIT OR GPL-3.0-only'), true)
    assert.equal(licenseAllowed('MIT AND GPL-3.0-only'), false)
    assert.equal(licenseAllowed('MIT AND (Apache-2.0 OR GPL-3.0-only)'), true)
    assert.equal(licenseAllowed('(MIT AND GPL-3.0-only) OR ISC'), true)
    assert.equal(licenseAllowed('GPL-2.0-only OR MIT AND GPL-3.0-only'), false, 'AND binds tighter than OR')
    assert.equal(licenseAllowed('Apache-2.0 WITH LLVM-exception'), true)
    assert.equal(licenseAllowed('MIT AND'), false, 'malformed')
    assert.equal(licenseAllowed('UNKNOWN'), false)
    const t = licenseTally({ packages: { 'node_modules/mixed': { version: '1.0.0', license: 'MIT AND GPL-3.0-only' } } })
    assert.deepEqual(t.outside, ['mixed@1.0.0 (MIT AND GPL-3.0-only)'])
  })

  it('lists non-registry sources and install scripts', () => {
    assert.deepEqual(nonRegistryResolved(after).map((e) => e.name), ['vendor-worker'])
    assert.deepEqual(installScripts(after), ['native@1.0.0'])
  })
})

describe('unpinnedActions', () => {
  it('flags tags and branches, skips SHAs and local actions', () => {
    const out = unpinnedActions({
      '.github/workflows/ci.yml': [
        '      - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v4',
        '      - uses: ./.github/actions/setup',
        '    uses: tetherto/docs-template/.github/workflows/vale-docs.yml@vale',
        "      - uses: 'actions/setup-node@v4'"
      ].join('\n')
    })
    assert.deepEqual(out.map((u) => [u.line, u.uses]), [
      [3, 'tetherto/docs-template/.github/workflows/vale-docs.yml@vale'],
      [4, 'actions/setup-node@v4']
    ])
  })
})

function harnessResult (overrides = {}) {
  return {
    profileId: 'cap-1280devices-4workers-20261203',
    deviceCount: 1280,
    workerCount: 4,
    workersBreakdown: [{ type: 'mdk-worker-avalon', model: 'a1346', deviceCount: 320 }],
    headroomRatio: 0.19,
    throughput: { completed: 2585, rejected: 0, timedOut: 0, readsPerSec: 496.6 },
    resourceSummary: { mocks: { avgRssMiB: 300, avgCpuPct: 50 }, kernel: { avgRssMiB: 200, avgCpuPct: 30 }, 'worker-0': { avgRssMiB: 100, avgCpuPct: 10 } },
    latencies: { telemetrySingle: { p99Ms: 861.7 }, actionE2e: { p99Ms: 36 }, actionExec: { p99Ms: 9 } },
    routineActions: { ratePerSec: 5, attempted: 150, outcomes: { SUCCESS: 150 } },
    fleetActions: [
      { mode: 'individual', devices: 1280, calls: 1280, succeeded: 1280, failed: 0, unsettled: 0, allExecutedMs: 3361 },
      { mode: 'batch', devices: 1280, calls: 4, succeeded: 1280, failed: 0, unsettled: 0, allExecutedMs: 4957 }
    ],
    actionCapacity: { capacityPerSec: 200, ceilingPerSec: 225.2 },
    thresholds: { headroomGreenBelow: 0.7, actionE2eP99GreenMs: 500, fleetActionGreenMs: 60000, actionCapacityTargetPerSec: 50 },
    verdict: { telemetryFreshness: 'green', actionE2eP99: 'green', fleetAction: 'green', actionCapacity: 'green', steadyCpu: 'green', rejectsPlusTimeouts: 'green', rssSlope: 'green', overall: 'green' },
    ...overrides
  }
}

describe('security verdict', () => {
  const suites = [{ path: 'a.test.js', workspace: 'backend/core/rbac', covers: 'x', exists: true, workspaceExitCode: 0 }]

  it('fails on a secret-scan finding and warns on a scanner error', () => {
    assert.equal(sectionStatuses({ security: { suites, trackedSecrets: [], tools: [{ exitCode: 0, outcome: 'clean' }] } }).securityTests, 'pass')
    assert.equal(sectionStatuses({ security: { suites, trackedSecrets: [], tools: [{ exitCode: 3, outcome: 'findings', findings: 2 }] } }).securityTests, 'fail')
    assert.equal(sectionStatuses({ security: { suites, trackedSecrets: [], tools: [{ exitCode: 1, outcome: 'error' }] } }).securityTests, 'warn')
    assert.equal(toolOutcome({ exitCode: 1 }), 'error', 'an older result without outcome is not read as clean')
    const md = renderReport({ date: '2026-12-03', security: { suites, trackedSecrets: [], tools: [{ command: 'gitleaks detect --redact', exitCode: 3, outcome: 'findings', findings: 2, log: 'g.json' }] } })
    assert.match(md, /Security tests: \*\*FAIL\.\*\*/)
    assert.match(md, /\*\*2 finding\(s\)\*\*/)
  })

  it('points suites at the latest non-superseded workspace result', () => {
    const out = suiteResults(
      [{ path: 'a', workspace: 'backend/core/rbac' }, { path: 'b', workspace: 'ui' }, { path: 'c', workspace: 'packages/cli' }],
      [{ name: 'backend/core/rbac', exitCode: 1 }, { name: 'ui', group: 'ui', exitCode: 1, superseded: true }, { name: 'ui (after rebuild)', group: 'ui', exitCode: 0 }]
    )
    assert.deepEqual(out.map((s) => s.workspaceExitCode), [1, 0, null])
  })
})

describe('mergeTestWorkspaces', () => {
  it('replaces only the rerun workspaces, in place, and keeps the others', () => {
    const prev = [
      { name: 'backend/core/kernel', exitCode: 1 },
      { name: 'backend/core/rbac', exitCode: 0 },
      { name: 'ui build', group: 'ui', exitCode: 0 },
      { name: 'ui', group: 'ui', exitCode: 1 }
    ]
    const merged = mergeTestWorkspaces(prev, [{ name: 'backend/core/rbac', exitCode: 0, rerun: true }, { name: 'packages/cli', exitCode: 0 }])
    assert.deepEqual(merged.map((w) => `${w.name}:${w.exitCode}${w.rerun ? ':rerun' : ''}`), ['backend/core/kernel:1', 'backend/core/rbac:0:rerun', 'ui build:0', 'ui:1', 'packages/cli:0'])
    assert.equal(sectionStatuses({ tests: { workspaces: merged } }).tests, 'fail', 'the kernel failure survives a rerun of rbac')

    const ui = mergeTestWorkspaces(prev, [{ name: 'ui', group: 'ui', exitCode: 0 }])
    assert.deepEqual(ui.map((w) => w.name), ['backend/core/kernel', 'backend/core/rbac', 'ui'], 'a ui rerun replaces every earlier ui entry')
  })
})

describe('summarizeBenchmark', () => {
  it('quotes the write path and leaves the simulator out of resource sums', () => {
    const s = summarizeBenchmark(harnessResult())
    assert.equal(s.actionE2eP99Ms, 36)
    assert.equal(s.fleet.slowestMs, 4957)
    assert.equal(s.fleet.incompleteRuns, 0)
    assert.equal(s.fleet.commands, 2560)
    assert.equal(s.capacityPerSec, 200)
    assert.equal(s.rssSumMiB, 300)
    assert.equal(s.busiestCpuPct, 30)
    assert.equal(s.legacyActionSubmitP99Ms, null)
  })

  it('keeps the flood accept p99 for results from the older harness', () => {
    const old = harnessResult({ actionCapacity: undefined, fleetActions: undefined, routineActions: undefined, latencies: { actionSubmit: { p99Ms: 2510.5 } } })
    const s = summarizeBenchmark(old)
    assert.equal(s.legacyActionSubmitP99Ms, 2510.5)
    assert.equal(s.fleet, null)
  })

  it('counts a fleet-wide run that did not finish instead of dropping it, and renders it', () => {
    const s = summarizeBenchmark(harnessResult({
      fleetActions: [
        { mode: 'individual', devices: 1280, calls: 1280, succeeded: 1280, failed: 0, unsettled: 0, allExecutedMs: 3361 },
        { mode: 'batch', devices: 1280, calls: 4, succeeded: 1270, failed: 10, unsettled: 4, allExecutedMs: null }
      ],
      verdict: { ...harnessResult().verdict, fleetAction: 'red', overall: 'red' }
    }))
    assert.equal(s.fleet.slowestMs, 3361)
    assert.equal(s.fleet.incompleteRuns, 1)
    assert.equal(s.fleet.failed, 10, 'unsettled devices are already inside failed')
    const md = renderReport({ date: '2026-12-03', bench: { devices: 1280, runs: [{ id: 'r', workers: 4, command: 'node x', exitCode: 1, seconds: 1, summary: s }] } })
    assert.match(md, /\*\*not reached in 1 of 2 run\(s\)\*\*; slowest finished run 3,361 ms \*\*red\*\*/)
    assert.doesNotMatch(md, /\| 3,361 ms green/)

    const none = summarizeBenchmark(harnessResult({ fleetActions: [{ devices: 2, succeeded: 0, failed: 2, unsettled: 2, allExecutedMs: null }] }))
    assert.equal(none.fleet.slowestMs, null)
    assert.equal(none.fleet.incompleteRuns, 1)
    assert.match(renderReport({ date: 'd', bench: { devices: 2, runs: [{ id: 'n', workers: 1, command: 'x', exitCode: 1, seconds: 1, summary: none }] } }), /not reached in 1 of 1 run\(s\)\*\*; no run finished/)
  })

  it('counts every failure the rejects verdict counts: reads, the action flood and unexecuted commands', () => {
    const old = summarizeBenchmark(harnessResult({ routineActions: undefined, fleetActions: undefined, actionLoad: { completed: 10, rejected: 2, timedOut: 1 } }))
    assert.equal(old.rejected, 2)
    assert.equal(old.timedOut, 1)
    const writePath = summarizeBenchmark(harnessResult({
      routineActions: { ratePerSec: 5, attempted: 150, outcomes: { SUCCESS: 148, FAILED: 2 } },
      fleetActions: [{ devices: 1280, failed: 3, succeeded: 1277, allExecutedMs: null }]
    }))
    assert.equal(writePath.notExecuted, 5)
    const md = renderReport({ date: '2026-12-03', bench: { devices: 1280, runs: [{ id: 'r', workers: 4, command: 'node x', exitCode: 1, seconds: 1, summary: old }] } })
    assert.match(md, /\| Rejected \+ timed-out \+ not executed = 0 \| 3 /)
  })
})

describe('renderReport', () => {
  const results = {
    date: '2026-12-03',
    outDir: '/tmp/run',
    env: { mdkVersion: '0.15.0', git: { branch: 'main', commit: 'abc1234', subject: 'x', dirtyAtStart: [] }, host: { cpuModel: 'CPU', cpuCoresLogical: 12, ramGiB: 16, os: 'macOS' }, node: 'v24', npm: '11' },
    tests: {
      commands: ['npm run test -w backend/core/rbac'],
      workspaces: [
        { name: 'backend/core/rbac', group: 'root', exitCode: 0, seconds: 4, log: 'logs/tests/rbac.log', parsed: { suites: [], totals: { passed: 42, total: 42, failed: 0 } }, unit: { passed: 42, total: 42 }, integration: null },
        { name: 'backend/core/kernel', group: 'root', exitCode: 1, seconds: 90, log: 'logs/tests/kernel.log', parsed: { suites: [], totals: { passed: 389, total: 391, failed: 2 } }, unit: { passed: 274, total: 274 }, integration: { passed: 115, total: 117 } }
      ]
    },
    bench: { devices: 1280, runs: [{ id: 'cap-1280devices-4workers-20261203', workers: 4, command: 'node processes/run-process.js', exitCode: 0, seconds: 500, summary: summarizeBenchmark(harnessResult()) }] }
  }

  it('renders every section, marks phases that did not run, and lists data-driven follow-ups', () => {
    const md = renderReport(results)
    assert.match(md, /^# MDK 0\.15\.0 local verification report \(2026-12-03\)/)
    assert.match(md, /## 1\. npm dependency vulnerabilities\n\nNot run in this pass/)
    assert.match(md, /\| backend\/core\/kernel \| 274\/274 \| 115\/117 \| 1 \| 90 s \|/)
    assert.match(md, /Unit and integration tests: \*\*FAIL\.\*\* 433 tests across 2 runs, 2 failures; non-zero exit: `backend\/core\/kernel`/)
    assert.match(md, /\| Routine action e2e p99 ≤ 500 ms \| 36 ms green \|/)
    assert.match(md, /Security blueprint conformance: \*\*NOT REVIEWED\*\*/)
    assert.match(md, /1\. Fix the failing tests in `backend\/core\/kernel`/)
  })

  it('includes the blueprint review and the agent notes', () => {
    const blueprint = {
      controls: [
        { control: 'RBAC default deny', status: 'MATCH', evidence: '`policy.js:8`' },
        { control: 'UI keeps the access token in memory', status: 'DRIFT', evidence: 'see below' }
      ],
      drifts: [{ title: 'token persisted to localStorage', details: ['The code persists it'] }]
    }
    const notes = { sections: { 5: ['Interpretation line'], 6: ['## 6. Extra', 'Body'] }, followUps: ['Re-run the 2-Worker profile'] }
    const md = renderReport(results, { blueprint, notes })
    assert.match(md, /#### Results: 1 MATCH, 1 DRIFT/)
    assert.match(md, /\*\*2 controls checked: 1 match, 1 drift\.\*\* UI keeps the access token in memory/)
    assert.match(md, /#### DRIFT: token persisted to localStorage/)
    assert.match(md, /Interpretation line/)
    assert.match(md, /## 6\. Extra\nBody/)
    assert.match(md, /Resolve the blueprint drift: token persisted to localStorage/)
    assert.match(md, /Re-run the 2-Worker profile/)
  })

  it('lists licences accepted by a scoped exception in the review and counts them in the summary', () => {
    const review = {
      baseline: 'v1.0.0',
      licenses: [{
        lockfile: 'ui/package-lock.json',
        packages: 3,
        counts: { MIT: 2, 'OFL-1.1': 1 },
        outside: [],
        exceptions: ['@fontsource-variable/jetbrains-mono@5.3.0 (OFL-1.1), webfont']
      }]
    }
    const md = renderReport({ ...results, review })
    assert.match(md, /- Accepted by a scoped exception: `@fontsource-variable\/jetbrains-mono@5\.3\.0 \(OFL-1\.1\), webfont`/)
    assert.doesNotMatch(md, /Outside the allowlist, check by hand/)
    assert.match(md, /0 licence\(s\) outside the allowlist, 1 accepted by a scoped exception, 0 unpinned action ref\(s\)/)
    const none = renderReport({ ...results, review: { ...review, licenses: [{ ...review.licenses[0], exceptions: [] }] } })
    assert.match(none, /0 licence\(s\) outside the allowlist, 0 unpinned action ref\(s\)/)
  })

  it('names the red benchmark criteria in the follow-ups', () => {
    const red = summarizeBenchmark(harnessResult({ verdict: { telemetryFreshness: 'green', actionCapacity: 'red', overall: 'red' } }))
    const out = autoFollowUps({ bench: { runs: [{ id: 'r', summary: red }] } })
    assert.deepEqual(out, ['Investigate the red benchmark criteria in `r`: actionCapacity'])
  })
})

describe('CLIs', () => {
  it('run-checks refuses a directory that is not the monorepo root', () => {
    const dir = tmpdir()
    try {
      const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'run-checks.mjs'), '--repo', dir, '--out', path.join(dir, 'out')], { encoding: 'utf8' })
      assert.equal(r.status, 2)
      assert.match(r.stderr, /not the MDK monorepo root/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('run-checks refuses to resume results from another commit unless told to', () => {
    const dir = tmpdir()
    try {
      fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ date: '2026-12-03', env: { git: { commit: '0000000' } } }))
      const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'run-checks.mjs'), '--repo', REPO, '--out', dir, '--resume', '--phases', 'security'], { encoding: 'utf8' })
      assert.equal(r.status, 2)
      assert.match(r.stderr, /holds results from commit 0000000/)
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8')).env.git.commit, '0000000', 'saved results untouched')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('lists each phase\'s commit when they differ', () => {
    const md = renderReport({
      date: '2026-12-03',
      env: { git: { commit: 'aaaaaaa', dirtyAtStart: [] }, host: {} },
      phaseRuns: { deps: { commit: 'aaaaaaa', dirty: 0, startedAt: 't1' }, bench: { commit: 'bbbbbbb', subject: 'later', dirty: 2, startedAt: 't2' } }
    })
    assert.match(md, /Phases ran on different commits/)
    assert.match(md, /bench: `bbbbbbb` \("later"\), 2 changed path\(s\), t2/)
    assert.doesNotMatch(renderReport({ date: 'd', env: { git: { commit: 'aaaaaaa' }, host: {} }, phaseRuns: { deps: { commit: 'aaaaaaa' } } }), /different commits/)
  })

  it('run-checks rejects an unknown phase', () => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'run-checks.mjs'), '--repo', REPO, '--phases', 'lint'], { encoding: 'utf8' })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /unknown phase lint/)
  })

  it('render-report writes the report and refuses to overwrite it or follow a symlink', () => {
    const dir = tmpdir()
    try {
      const resultsPath = path.join(dir, 'results.json')
      fs.writeFileSync(resultsPath, JSON.stringify({ date: '2026-12-03', outDir: dir }))
      const out = path.join(dir, 'report.md')
      const render = (...extra) => spawnSync(process.execPath, [path.join(SCRIPTS, 'render-report.mjs'), '--results', resultsPath, '--out', out, ...extra], { encoding: 'utf8' })
      assert.equal(render().status, 0)
      assert.match(fs.readFileSync(out, 'utf8'), /local verification report \(2026-12-03\)/)
      const again = render()
      assert.equal(again.status, 2)
      assert.match(again.stderr, /already exists/)
      assert.equal(render('--force').status, 0)

      const link = path.join(dir, 'link.md')
      fs.symlinkSync(path.join(dir, 'victim.md'), link)
      const viaLink = spawnSync(process.execPath, [path.join(SCRIPTS, 'render-report.mjs'), '--results', resultsPath, '--out', link, '--force'], { encoding: 'utf8' })
      assert.equal(viaLink.status, 2)
      assert.equal(fs.existsSync(path.join(dir, 'victim.md')), false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
