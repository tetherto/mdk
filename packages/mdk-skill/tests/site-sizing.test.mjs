import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseSiteDescription,
  compileEnvelope,
  mergeRepeatRuns,
  deriveFamilyProfiles,
  fitEmptySite,
  fromHarnessReport,
  sizeSite,
  matchRecommendation,
  renderRecommendation,
  THRESHOLDS
} from '../src/skills/mdk-site-sizing/scripts/lib.mjs'

const WORKSTATION = {
  referenceTier: 'custom',
  cpuModel: 'Apple M3 Max',
  cpuCoresPhysical: '14',
  ramGiB: '36',
  networkPath: 'simulated-in-process'
}

function measured (profileId, deviceCount, workerCount, status, rssSumMiB = 100) {
  return {
    profileId,
    tier: 'custom',
    hardware: WORKSTATION,
    deviceCount,
    workerCount,
    workers: [{ type: 'mdk-worker-avalon', model: 'a1346', deviceCount }],
    status,
    headroomRatio: 0.1,
    rssSumMiB,
    cpuSumPct: 10,
    readP99Ms: 300,
    actionP99Ms: 20,
    source: 'measured'
  }
}

const fixtures = [
  {
    profileId: 'cap-10devices-1workers',
    tier: 'edge',
    deviceCount: 10,
    workerCount: 1,
    workers: [{ type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 10 }],
    status: 'green',
    rssSumMiB: 400,
    cpuSumPct: 20,
    readP99Ms: 40,
    actionP99Ms: 70,
    source: 'fixture'
  },
  {
    profileId: 'cap-100devices-2workers',
    tier: 'site-server',
    deviceCount: 100,
    workerCount: 2,
    workers: [{ type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 100 }],
    status: 'green',
    rssSumMiB: 1200,
    cpuSumPct: 60,
    readP99Ms: 70,
    actionP99Ms: 110,
    source: 'fixture'
  }
]

describe('parseSiteDescription', () => {
  it('reads a number-word family and edge host', () => {
    const facts = parseSiteDescription(
      'A single rack of ten Whatsminer M56S colocated with a small edge box: 4 physical cores, 8 GiB RAM, SATA SSD.'
    )
    assert.equal(facts.deviceCount, 10)
    assert.equal(facts.devices[0].type, 'mdk-worker-whatsminer')
    assert.equal(facts.devices[0].model, 'm56s')
    assert.equal(facts.host.tier, 'edge')
    assert.equal(facts.host.cpuCoresPhysical, 4)
    assert.equal(facts.host.ramGiB, 8)
    assert.equal(facts.host.diskType, 'sata')
  })

  it('reads mixed families and a site-server host', () => {
    const facts = parseSiteDescription(
      'Sixty Whatsminer M56S and forty Antminer S19 XP sharing one 16-core NVMe site server.'
    )
    assert.equal(facts.deviceCount, 100)
    const types = facts.devices.map((d) => d.type).sort()
    assert.deepEqual(types, ['mdk-worker-antminer', 'mdk-worker-whatsminer'])
    assert.equal(facts.host.tier, 'site-server')
    assert.equal(facts.host.diskType, 'nvme')
  })

  it('maps MicroBT to whatsminer', () => {
    const facts = parseSiteDescription('About fifty MicroBT miners on a proper site server.')
    assert.equal(facts.deviceCount, 50)
    assert.equal(facts.devices[0].type, 'mdk-worker-whatsminer')
    assert.equal(facts.host.tier, 'site-server')
  })
})

describe('sizeSite', () => {
  const envelope = compileEnvelope(fixtures)

  it('stays inside the green covering profile', () => {
    const rec = sizeSite(parseSiteDescription('ten Whatsminer M56S on an edge box, 4 cores, 8 GiB, SATA'), envelope)
    assert.equal(rec.status, 'green')
    assert.equal(rec.workerCount, 1)
    assert.equal(rec.matchingProfileId, 'cap-10devices-1workers')
    assert.equal(rec.kernels, 1)
    assert.equal(rec.gateways, 1)
  })

  it('returns unmeasured for a family the envelope does not have', () => {
    const rec = sizeSite(parseSiteDescription('A handful of Avalon miners on an SD-card Raspberry Pi.'), envelope)
    assert.equal(rec.status, 'unmeasured')
    const result = matchRecommendation(rec, { status: 'unmeasured', tier: 'edge' })
    assert.equal(result.ok, true, result.errors.join('; '))
  })
})

describe('mergeRepeatRuns', () => {
  it('makes a profile red when any of its runs was red', () => {
    const [merged] = mergeRepeatRuns([
      measured('cap-5000devices-5workers-r1', 5000, 5, 'red'),
      measured('cap-5000devices-5workers-r2', 5000, 5, 'green')
    ])
    assert.equal(merged.profileId, 'cap-5000devices-5workers')
    assert.equal(merged.status, 'red')
    assert.deepEqual(merged.runs.map((r) => r.status), ['red', 'green'])
  })

  it('takes the most common status when no run was red', () => {
    const [merged] = mergeRepeatRuns([
      measured('cap-10devices-1workers-r1', 10, 1, 'amber'),
      measured('cap-10devices-1workers-r2', 10, 1, 'green'),
      measured('cap-10devices-1workers-r3', 10, 1, 'green')
    ])
    assert.equal(merged.status, 'green')
  })

  it('takes the worse status on a tie', () => {
    const [merged] = mergeRepeatRuns([
      measured('cap-10devices-1workers-r1', 10, 1, 'green'),
      measured('cap-10devices-1workers-r2', 10, 1, 'amber')
    ])
    assert.equal(merged.status, 'amber')
  })

  it('keeps the worst resource number across runs', () => {
    const [merged] = mergeRepeatRuns([
      measured('cap-100devices-1workers-r1', 100, 1, 'green', 600),
      measured('cap-100devices-1workers-r2', 100, 1, 'green', 660)
    ])
    assert.equal(merged.rssSumMiB, 660)
  })

  it('compileEnvelope sizes against the merged profile, not the best run', () => {
    const envelope = compileEnvelope([
      measured('cap-2000devices-4workers', 2000, 4, 'green'),
      measured('cap-5000devices-5workers-r1', 5000, 5, 'red'),
      measured('cap-5000devices-5workers-r2', 5000, 5, 'green')
    ])
    assert.equal(envelope.profiles.length, 2)
    assert.equal(envelope.supportedUpTo.custom['mdk-worker-avalon'].devices, 2000)
    const rec = sizeSite(parseSiteDescription('4,000 Avalon miners on a 32-core server'), envelope)
    assert.equal(rec.status, 'beyond-envelope')
  })

  it('does not merge runs with identical capacity IDs across different hardware or fleets', () => {
    const epycHardware = {
      referenceTier: 'custom',
      cpuModel: 'AMD EPYC 7B12',
      cpuCoresPhysical: 4,
      ramGiB: 31
    }
    const m3Avalon = measured('cap-1000devices-1workers', 1000, 1, 'green', 1200)
    const epycWhatsminer = {
      ...measured('cap-1000devices-1workers', 1000, 1, 'red', 1800),
      hardware: epycHardware,
      workers: [{ type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 1000 }]
    }
    const merged = mergeRepeatRuns([m3Avalon, epycWhatsminer])
    assert.equal(merged.length, 2)
    const m3 = merged.find((p) => p.hardware.cpuModel === 'Apple M3 Max')
    const epyc = merged.find((p) => p.hardware.cpuModel === 'AMD EPYC 7B12')
    assert.equal(m3.status, 'green')
    assert.equal(m3.rssSumMiB, 1200)
    assert.equal(epyc.status, 'red')
    assert.equal(epyc.rssSumMiB, 1800)
    assert.notEqual(m3.profileId, epyc.profileId)
  })

  it('keeps non-custom hardware, version, model, and split variants distinct with collision-free IDs', () => {
    const base = measured('cap-1000devices-2workers', 1000, 2, 'green', 1200)
    const diffRam = { ...base, hardware: { ...base.hardware, ramGiB: 64 } }
    const diffVersion = { ...base, hardware: { ...base.hardware, mdkVersion: '0.11.0' } }
    const diffModel = {
      ...base,
      workers: [{ type: 'mdk-worker-avalon', model: 'a1466', deviceCount: 1000 }]
    }
    const balancedSplit = {
      ...base,
      workers: [
        { type: 'mdk-worker-avalon', model: 'a1346', deviceCount: 500 },
        { type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 500 }
      ]
    }
    const skewedSplit = {
      ...base,
      workers: [
        { type: 'mdk-worker-avalon', model: 'a1346', deviceCount: 800 },
        { type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 200 }
      ]
    }
    // Synthesized slug for `base`/`diffRam` could collide with another entry's non-conflicting baseId.
    const spoiler = measured('cap-1000devices-2workers-mdk-worker-avalon-workstation-apple-m3-max', 100, 1, 'green', 400)

    const merged = mergeRepeatRuns([base, diffRam, diffVersion, diffModel, balancedSplit, skewedSplit, spoiler])
    assert.equal(merged.length, 7)
    const ids = merged.map((p) => p.profileId)
    assert.equal(new Set(ids).size, 7, `expected unique profileIds, got: ${ids.join(', ')}`)
    assert.ok(ids.includes(spoiler.profileId))
  })
})

describe('sizeSite on a measured workstation envelope', () => {
  const envelope = compileEnvelope([
    measured('cap-1000devices-1workers', 1000, 1, 'green', 1300),
    measured('cap-2000devices-1workers', 2000, 1, 'green', 1700)
  ])

  it('never puts more devices on a Worker than the recommended cap', () => {
    const rec = sizeSite(parseSiteDescription('1,500 Avalon miners on a 32-core NVMe server'), envelope)
    assert.equal(rec.status, 'green')
    assert.equal(rec.devicesPerWorker, 750)
    assert.equal(rec.workerCount, 2)
    assert.ok(rec.caveats.some((c) => c.includes('caps a Worker at 1000 devices')), rec.caveats.join(' | '))
  })
})

describe('parseSiteDescription host words', () => {
  it('reads a workstation as a custom host and A1346 as Avalon', () => {
    const facts = parseSiteDescription('Five hundred A1346 miners on one workstation, 14 cores, 36 GiB, NVMe.')
    assert.equal(facts.host.tier, 'custom')
    assert.equal(facts.devices[0].type, 'mdk-worker-avalon')
    assert.equal(facts.devices[0].model, 'a1346')
    assert.equal(facts.deviceCount, 500)
  })
})

describe('matchRecommendation caveats', () => {
  it('fails when an expected caveat is missing', () => {
    const result = matchRecommendation({ status: 'green', kernels: 1, gateways: 1, caveats: [] }, {
      status: 'green',
      caveatIncludes: ['caps a Worker']
    })
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /caveats/)
  })
  it('fails when workerCount disagrees with the workers layout split', () => {
    const result = matchRecommendation(
      { status: 'green', kernels: 1, gateways: 1, workerCount: 2, workers: [{ workerCount: 2 }, { workerCount: 1 }], caveats: [] },
      { status: 'green', workerCount: 2 }
    )
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /disagrees with workers split/)
  })
})

describe('mixed-fleet runs', () => {
  const mixed = {
    ...measured('cap-4500devices-6workers', 4500, 6, 'green', 4500),
    workers: [
      { type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 800 },
      { type: 'mdk-worker-whatsminer', model: 'm63', deviceCount: 650 },
      { type: 'mdk-worker-whatsminer', model: 'm30sp', deviceCount: 750 },
      { type: 'mdk-worker-antminer', model: 's19xp', deviceCount: 700 },
      { type: 'mdk-worker-antminer', model: 's19xp_h', deviceCount: 850 },
      { type: 'mdk-worker-avalon', model: 'a1346', deviceCount: 750 }
    ]
  }

  it('derives a profile for every proper subset of its families', () => {
    const ids = deriveFamilyProfiles([mixed]).map((p) => p.profileId).sort()
    assert.deepEqual(ids, [
      'cap-4500devices-6workers/antminer',
      'cap-4500devices-6workers/antminer+avalon',
      'cap-4500devices-6workers/antminer+whatsminer',
      'cap-4500devices-6workers/avalon',
      'cap-4500devices-6workers/avalon+whatsminer',
      'cap-4500devices-6workers/whatsminer'
    ])
  })

  it("gives a derived profile its families' Workers, devices and share of site resources", () => {
    const whatsminer = deriveFamilyProfiles([mixed]).find((p) => p.profileId.endsWith('/whatsminer'))
    assert.equal(whatsminer.deviceCount, 2200)
    assert.equal(whatsminer.workerCount, 3)
    assert.equal(whatsminer.rssSumMiB, 2200)
    assert.equal(whatsminer.status, 'green')
    assert.equal(whatsminer.derivedFrom, 'cap-4500devices-6workers')
  })

  it('derives nothing from a red run', () => {
    assert.deepEqual(deriveFamilyProfiles([{ ...mixed, status: 'red' }]), [])
  })

  it('sizes a single-family site from the mixed run', () => {
    const rec = sizeSite(parseSiteDescription('2,000 Whatsminer M56S on a 16-core NVMe server'), compileEnvelope([mixed]))
    assert.equal(rec.status, 'green')
    assert.equal(rec.matchingProfileId, 'cap-4500devices-6workers/whatsminer')
    assert.equal(rec.workerCount, 3)
    assert.equal(rec.envelope.supportedUpTo.devices, 2200)
  })

  it('gives every device family its own Worker', () => {
    const rec = sizeSite(parseSiteDescription('Sixty Avalon and forty Whatsminer M56S on a 16-core NVMe server'), compileEnvelope([mixed]))
    assert.equal(rec.status, 'green')
    assert.equal(rec.workerCount, 2)
    assert.equal(rec.devicesPerWorker, 50)
    assert.deepEqual(rec.workers.map((w) => [w.type, w.workerCount]), [
      ['mdk-worker-avalon', 1],
      ['mdk-worker-whatsminer', 1]
    ])
  })

  it('plans per-family Workers first so workerCount always equals the layout total', () => {
    const env = compileEnvelope([
      mixed,
      measured('cap-2000devices-2workers', 2000, 2, 'green'),
      measured('cap-5000devices-5workers', 5000, 5, 'red')
    ])
    const evenSplit = sizeSite(
      parseSiteDescription('1,000 Whatsminer, 1,000 Antminer and 1,000 Avalon on a 16-core NVMe server'),
      env
    )
    assert.equal(evenSplit.status, 'green')
    assert.equal(evenSplit.workerCount, 6)
    assert.deepEqual(evenSplit.workers.map((w) => w.workerCount), [2, 2, 2])

    // Total fits under cap-4500devices-6workers (4,200 <= 4,500), but Avalon alone is 4,000 > 2,000 green bound.
    const avalonHeavy = sizeSite(
      parseSiteDescription('4,000 Avalon, 100 Whatsminer and 100 Antminer on a 16-core NVMe server'),
      env
    )
    assert.equal(avalonHeavy.status, 'beyond-envelope')
    assert.ok(avalonHeavy.caveats.some((c) => c.includes('mdk-worker-avalon: 4000 requested, measured green up to 2000')), avalonHeavy.caveats.join(' | '))
    assert.ok(!avalonHeavy.caveats.some((c) => c.includes('4200 devices is past')), avalonHeavy.caveats.join(' | '))

    // Total 4,500 with each family within its green measured capacity stays green.
    const withinPerFamily = sizeSite(
      parseSiteDescription('2,000 Avalon, 1,500 Whatsminer and 1,000 Antminer on a 16-core NVMe server'),
      env
    )
    assert.equal(withinPerFamily.status, 'green')

    const unknownSplit = sizeSite({
      deviceCount: 3000,
      devices: [
        { type: 'mdk-worker-whatsminer', model: 'm56s', count: null },
        { type: 'mdk-worker-antminer', model: 's19xp', count: null }
      ],
      host: { tier: 'site-server' }
    }, env)
    assert.equal(unknownSplit.workerCount, 4)
    assert.deepEqual(unknownSplit.workers.map((w) => [w.deviceCount, w.workerCount]), [
      [1500, 2],
      [1500, 2]
    ])

    const tinyUnknown = sizeSite({
      deviceCount: 1,
      devices: [
        { type: 'mdk-worker-whatsminer', model: 'm56s', count: null },
        { type: 'mdk-worker-antminer', model: 's19xp', count: null }
      ],
      host: { tier: 'site-server' }
    }, env)
    assert.equal(tinyUnknown.workerCount, 2)
    assert.deepEqual(tinyUnknown.workers.map((w) => w.deviceCount), [1, 0])
  })

  it('quotes the measured point, not a straight-line scale-down, below the smallest profile', () => {
    const rec = sizeSite(parseSiteDescription('About fifty Whatsminers on a 16-core NVMe server'), compileEnvelope([mixed]))
    assert.equal(rec.rssSumMiB, 2200)
    assert.ok(rec.caveats.some((c) => c.includes('read them as an upper bound')), rec.caveats.join(' | '))
  })
})

// A full harness report: per-process resources, a simulator process and a
// zero-device baseline with one idle process per Worker.
function harnessReport (profileId, deviceCount, workerCount, { workerRss, kernelRss = 120, gatewayRss = 110, idleWorkerRss = 80 }) {
  const proc = (rss, cpu = 1) => ({ avgRssMiB: rss, avgCpuPct: cpu })
  const resourceSummary = { mocks: proc(500, 50), kernel: proc(kernelRss), gateway: proc(gatewayRss) }
  const zero = { kernel: proc(kernelRss), gateway: proc(gatewayRss) }
  for (let i = 0; i < workerCount; i++) {
    resourceSummary[`worker-${i}`] = proc(workerRss)
    zero[`worker-${i}`] = proc(idleWorkerRss)
  }
  return {
    profileId,
    hardware: { referenceTier: 'custom' },
    deviceCount,
    workerCount,
    workersBreakdown: [{ type: 'mdk-worker-avalon', model: 'a1346', deviceCount }],
    verdict: { overall: 'green' },
    headroomRatio: 0.1,
    resourceSummary,
    zeroDeviceBaseline: { resourceSummary: zero },
    latencies: { telemetrySingle: { p99Ms: 300 }, actionSubmit: { p99Ms: 20 } }
  }
}

describe('empty-site baseline', () => {
  const reports = [
    harnessReport('cap-1000devices-1workers', 1000, 1, { workerRss: 830 }),
    harnessReport('cap-2000devices-2workers', 2000, 2, { workerRss: 830 })
  ]

  it('leaves the device simulator out of site memory and CPU', () => {
    const p = fromHarnessReport(reports[0])
    assert.equal(p.rssSumMiB, 120 + 110 + 830)
    assert.equal(p.cpuSumPct, 3)
  })

  it('fits a fixed cost plus a cost per idle Worker from the zero-device baselines', () => {
    const fit = fitEmptySite(reports)
    assert.deepEqual(fit.rssMiB, { base: 230, perWorker: 80 })
    assert.equal(fit.baselines, 2)
  })

  it('draws a small site on the line from an empty site, not at the smallest run', () => {
    const rec = sizeSite(parseSiteDescription('100 Avalon miners on a 16-core NVMe server'), compileEnvelope(reports))
    assert.equal(rec.status, 'green')
    assert.equal(rec.workerCount, 1)
    // empty site with 1 Worker: 310 MiB; 1,000 devices: 1,060 MiB
    assert.equal(rec.rssSumMiB, 310 + (1060 - 310) * 0.1)
    assert.deepEqual(rec.interpolatedBetween, ['empty-site', 'cap-1000devices-1workers'])
    assert.ok(rec.caveats.some((c) => c.includes('a line from an empty MDK site')), rec.caveats.join(' | '))
  })

  it('gives a derived family profile its own empty-site cost plus its share of the rest', () => {
    const mixed = harnessReport('cap-1000devices-2workers', 1000, 2, { workerRss: 455 })
    mixed.workersBreakdown = [
      { type: 'mdk-worker-avalon', model: 'a1346', deviceCount: 600 },
      { type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 400 }
    ]
    const envelope = compileEnvelope([mixed, ...reports])
    const whatsminer = envelope.profiles.find((p) => p.profileId === 'cap-1000devices-2workers/whatsminer')
    // site 1,140 MiB, its empty site 390 MiB; Whatsminer-only empty site 310 MiB plus 40% of 750
    assert.equal(whatsminer.rssSumMiB, 310 + 750 * 0.4)
  })

  it('quotes the amber profile measured value as upper bound when emptySite is null', () => {
    const amberReport = harnessReport('cap-500devices-1workers', 500, 1, { workerRss: 500 })
    amberReport.verdict.overall = 'amber'
    delete amberReport.zeroDeviceBaseline
    const env = compileEnvelope([amberReport])
    assert.equal(env.emptySite, null)
    const rec = sizeSite(parseSiteDescription('40 Avalon miners on a 16-core NVMe server'), env)
    assert.equal(rec.status, 'amber')
    assert.equal(rec.rssSumMiB, 120 + 110 + 500)
    assert.ok(rec.caveats.some((c) => c.includes('read them as an upper bound')), rec.caveats.join(' | '))
  })

  it('attaches an advisory caveat when matching a pre-0.12 run', () => {
    const legacyReport = harnessReport('cap-500devices-1workers', 500, 1, { workerRss: 400 })
    legacyReport.hardware.mdkVersion = '0.7.0 @ abcdef'
    const env = compileEnvelope([legacyReport])
    const rec = sizeSite(parseSiteDescription('500 Avalon miners on a 16-core NVMe server'), env)
    assert.ok(rec.caveats.some((c) => c.includes('Measured on MDK 0.7.0')), rec.caveats.join(' | '))

    const modernReport = harnessReport('cap-1000devices-1workers', 1000, 1, { workerRss: 830 })
    modernReport.hardware.mdkVersion = '0.12.1 @ fedcba'
    const mixedEnv = compileEnvelope([legacyReport, modernReport])
    const blendedRec = sizeSite(parseSiteDescription('850 Avalon miners on a 16-core NVMe server'), mixedEnv)
    assert.ok(blendedRec.caveats.some((c) => c.includes('Measured on MDK 0.7.0')), blendedRec.caveats.join(' | '))
  })

  it('adjusts memory for added workers when recommended worker count exceeds measured profile', () => {
    const reports = [
      harnessReport('cap-1000devices-1workers', 1000, 1, { workerRss: 830 }),
      harnessReport('cap-1000devices-2workers', 1000, 2, { workerRss: 830 }),
      harnessReport('cap-2000devices-1workers', 2000, 1, { workerRss: 1500 })
    ]
    const env = compileEnvelope(reports)
    assert.ok(env.emptySite?.rssMiB?.perWorker > 0)
    const rec = sizeSite(parseSiteDescription('2,000 Avalon miners on a 32-core NVMe server'), env)
    assert.equal(rec.workerCount, 2)
    assert.equal(rec.matchingProfileId, 'cap-2000devices-1workers')
    const measuredProfile = env.profiles.find((p) => p.profileId === 'cap-2000devices-1workers')
    const expectedRss = measuredProfile.rssSumMiB + env.emptySite.rssMiB.perWorker
    assert.equal(rec.rssSumMiB, expectedRss)
  })

  it('does not double-count extra workers when scaling from emptySite (green and amber)', () => {
    const whatsminer = harnessReport('cap-500devices-2workers', 500, 2, { workerRss: 300 })
    whatsminer.workersBreakdown = [{ type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 500 }]
    const avalonGreen = harnessReport('cap-2000devices-1workers', 2000, 1, { workerRss: 1500 })

    const greenEnv = compileEnvelope([avalonGreen, whatsminer])
    const greenRec = sizeSite(parseSiteDescription('1,500 Avalon miners on a 32-core NVMe server'), greenEnv)
    assert.equal(greenRec.status, 'green')
    assert.equal(greenRec.workerCount, 2)
    // emptySite(2w) = 390 MiB / 4% CPU; 1w->2w upper = 1730+80=1810 MiB / 3+1=4% CPU; t = 0.75
    assert.equal(greenRec.rssSumMiB, 390 + (1810 - 390) * 0.75)
    assert.equal(greenRec.cpuSumPct, 4)

    const avalonAmber = harnessReport('cap-2000devices-1workers', 2000, 1, { workerRss: 1500 })
    avalonAmber.verdict.overall = 'amber'
    const amberEnv = compileEnvelope([avalonAmber, whatsminer])
    const amberRec = sizeSite(parseSiteDescription('1,500 Avalon miners on a 32-core NVMe server'), amberEnv)
    assert.equal(amberRec.status, 'amber')
    assert.equal(amberRec.workerCount, 2)
    assert.equal(amberRec.rssSumMiB, 390 + (1810 - 390) * 0.75)
    assert.equal(amberRec.cpuSumPct, 4)
  })

  it('adds a caveat when worker scaling occurs without emptySite data', () => {
    const rawProfile = measured('cap-2000devices-1workers', 2000, 1, 'green', 1700)
    const env = compileEnvelope([rawProfile])
    assert.equal(env.emptySite, null)
    const rec = sizeSite(parseSiteDescription('2,000 Avalon miners on a 32-core NVMe server'), env)
    assert.equal(rec.workerCount, 2)
    assert.equal(rec.rssSumMiB, 1700)
    assert.equal(rec.caveats.some((c) => c.includes('reflect 1 Worker(s) from cap-2000devices-1workers')), true, rec.caveats.join(' | '))
  })

  it('interpolates an amber match from a smaller green profile instead of empty-site', () => {
    const green = { ...harnessReport('cap-1000devices-1workers', 1000, 1, { workerRss: 770 }) }
    green.hardware.mdkVersion = '0.7.0 @ abcdef'
    const amber = { ...harnessReport('cap-2000devices-2workers', 2000, 2, { workerRss: 845 }) }
    amber.verdict.overall = 'amber'
    amber.hardware.mdkVersion = '0.12.1 @ fedcba'
    const env = compileEnvelope([green, amber])
    const rec = sizeSite(parseSiteDescription('1,500 Avalon miners on a 16-core NVMe server'), env)
    assert.equal(rec.status, 'amber')
    assert.deepEqual(rec.interpolatedBetween, ['cap-1000devices-1workers', 'cap-2000devices-2workers'])
    assert.equal(rec.rssSumMiB, (1080 + 1920) / 2)
    assert.equal(rec.caveats.some((c) => c.includes('from an empty MDK site')), false, rec.caveats.join(' | '))
    assert.equal(rec.caveats.some((c) => c.includes('Measured on MDK 0.7.0')), true, rec.caveats.join(' | '))
  })
})

describe('regression guards for parser, unknown counts, beyond-envelope, and matchRecommendation', () => {
  const reports = [
    harnessReport('cap-1000devices-1workers', 1000, 1, { workerRss: 830 }),
    harnessReport('cap-2000devices-1workers', 2000, 1, { workerRss: 1500 }),
    { ...harnessReport('cap-5000devices-1workers', 5000, 1, { workerRss: 2200 }), verdict: { overall: 'red' } }
  ]
  const env = compileEnvelope(reports)

  it('does not treat trailing letters in brand names like Canaan as count 1 and preserves null unknown count', () => {
    const unknown = parseSiteDescription('Some Canaan Avalon miners on a 16-core server.')
    assert.equal(unknown.deviceCount, null)
    assert.deepEqual(unknown.devices, [{ type: 'mdk-worker-avalon', model: null, count: null }])
    const unknownRec = sizeSite(unknown, env)
    assert.equal(unknownRec.status, 'unmeasured')
    assert.equal(unknownRec.reason, 'device-count-unknown')
    assert.equal(unknownRec.deviceCount, null)

    const brandWithModel = parseSiteDescription('Eighty Canaan Avalon A1346 on a 16-core server.')
    assert.equal(brandWithModel.deviceCount, 80)
    assert.deepEqual(brandWithModel.devices, [{ type: 'mdk-worker-avalon', model: 'a1346', count: 80 }])
  })

  it('parses mixed family+model and treats mixed known+unknown counts as unmeasured', () => {
    const mixedModel = parseSiteDescription('Sixty Avalon and forty M56S on a 16-core NVMe site server.')
    assert.equal(mixedModel.deviceCount, 100)
    assert.deepEqual(mixedModel.devices.map((d) => [d.type, d.model, d.count]), [
      ['mdk-worker-avalon', null, 60],
      ['mdk-worker-whatsminer', 'm56s', 40]
    ])

    const partial = parseSiteDescription('Sixty Avalon and some Whatsminer M56S on a 16-core NVMe site server.')
    assert.equal(partial.deviceCount, null)
    assert.deepEqual(partial.devices.map((d) => [d.type, d.count]), [
      ['mdk-worker-avalon', 60],
      ['mdk-worker-whatsminer', null]
    ])

    const partialRec = sizeSite(partial, compileEnvelope([
      {
        ...harnessReport('cap-1000devices-2workers', 1000, 2, { workerRss: 500 }),
        workersBreakdown: [
          { type: 'mdk-worker-avalon', model: 'a1346', deviceCount: 500 },
          { type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 500 }
        ]
      }
    ]))
    assert.equal(partialRec.status, 'unmeasured')
    assert.equal(partialRec.reason, 'device-count-unknown')
    assert.equal(partialRec.deviceCount, null)
  })

  it('keeps beyond-envelope profile metadata and workers layout consistent with scaled metrics', () => {
    const rec = sizeSite(parseSiteDescription('5,000 Avalon miners on a 16-core NVMe site-server'), env)
    assert.equal(rec.status, 'beyond-envelope')
    assert.equal(rec.matchingProfileId, 'cap-2000devices-1workers')
    assert.equal(rec.envelope.nearestProfileId, 'cap-2000devices-1workers')
    assert.equal(rec.workers.reduce((s, w) => s + w.workerCount, 0), rec.workerCount)
    assert.equal(rec.workers.reduce((s, w) => s + w.deviceCount, 0), rec.deviceCount)
  })

  it('fails matchRecommendation on null/undefined expected metrics or device split mismatch', () => {
    const missing = matchRecommendation(
      { status: 'green', kernels: 1, gateways: 1, workerCount: undefined, rssSumMiB: null, caveats: [] },
      { status: 'green', workerCount: 2, rssSumMiB: 404 }
    )
    assert.equal(missing.ok, false)
    assert.match(missing.errors.join(' | '), /workerCount/)
    assert.match(missing.errors.join(' | '), /rssSumMiB/)

    const splitMismatch = matchRecommendation(
      { status: 'green', kernels: 1, gateways: 1, deviceCount: 100, workerCount: 2, workers: [{ deviceCount: 60, workerCount: 1 }, { deviceCount: 30, workerCount: 1 }], caveats: [] },
      { status: 'green' }
    )
    assert.equal(splitMismatch.ok, false)
    assert.match(splitMismatch.errors.join(' | '), /deviceCount/)
  })

  it('ignores indefinite articles "a" and "an" when parsing miner descriptions', () => {
    const anAntminer = parseSiteDescription('An Antminer S19 XP site with 200 miners on a 16-core NVMe site server')
    assert.equal(anAntminer.deviceCount, 200)
    assert.deepEqual(anAntminer.devices, [{ type: 'mdk-worker-antminer', model: 's19xp', count: 200 }])

    const aWhatsminer = parseSiteDescription('We are sizing a Whatsminer deployment of 500 miners on a 16-core NVMe site server')
    assert.equal(aWhatsminer.deviceCount, 500)
    assert.deepEqual(aWhatsminer.devices, [{ type: 'mdk-worker-whatsminer', model: 'm56s', count: 500 }])
  })

  it('combines repeated same-(type, model) groups before rounding Workers while keeping distinct models separate', () => {
    const wmEnv = compileEnvelope([{
      profileId: 'cap-100devices-1workers',
      tier: 'site-server',
      deviceCount: 100,
      workerCount: 1,
      workers: [{ type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 100 }],
      status: 'green',
      rssSumMiB: 600,
      cpuSumPct: 30,
      readP99Ms: 50,
      actionP99Ms: 90,
      source: 'fixture'
    }])
    const host = { tier: 'site-server', cpuCoresPhysical: 16, ramGiB: 64, diskType: 'nvme' }

    const sameModel = sizeSite({
      raw: '60 Whatsminer M56S + 40 Whatsminer M56S',
      host,
      deviceCount: 100,
      devices: [
        { type: 'mdk-worker-whatsminer', model: 'm56s', count: 60 },
        { type: 'mdk-worker-whatsminer', model: 'm56s', count: 40 }
      ]
    }, wmEnv)
    assert.equal(sameModel.workerCount, 1)
    assert.deepEqual(sameModel.workers, [{ type: 'mdk-worker-whatsminer', model: 'm56s', deviceCount: 100, workerCount: 1 }])

    const distinctModels = sizeSite({
      raw: '60 Whatsminer M56S + 40 Whatsminer M50S',
      host,
      deviceCount: 100,
      devices: [
        { type: 'mdk-worker-whatsminer', model: 'm56s', count: 60 },
        { type: 'mdk-worker-whatsminer', model: 'm50s', count: 40 }
      ]
    }, wmEnv)
    assert.equal(distinctModels.workerCount, 2)
    assert.deepEqual(distinctModels.workers.map((w) => [w.model, w.deviceCount, w.workerCount]), [
      ['m56s', 60, 1],
      ['m50s', 40, 1]
    ])
  })
})

describe('site write path', () => {
  function withWritePath (profileId, deviceCount, { e2e = 36, capacity = 200, fleet = [3361, 4957] } = {}) {
    const r = harnessReport(profileId, deviceCount, 1, { workerRss: deviceCount })
    r.latencies.actionE2e = { p99Ms: e2e }
    r.actionCapacity = { capacityPerSec: capacity }
    r.fleetActions = fleet.map((ms, i) => ({ rep: 1, mode: i ? 'batch' : 'individual', allExecutedMs: ms }))
    return r
  }

  it('mirrors the harness action bars, not the old flood-submit bar', () => {
    assert.equal(THRESHOLDS.actionSubmitP99Ms, undefined)
    assert.equal(THRESHOLDS.actionE2eP99GreenMs, 500)
    assert.equal(THRESHOLDS.fleetActionGreenMs, 60000)
    assert.equal(THRESHOLDS.actionCapacityTargetPerSec, 50)
  })

  it('reads e2e action p99, Kernel action capacity and the slowest fleet-wide action', () => {
    const p = fromHarnessReport(withWritePath('cap-1000devices-1workers', 1000))
    assert.equal(p.actionP99Ms, 36)
    assert.equal(p.actionP99Kind, 'e2e')
    assert.equal(p.actionCapacityPerSec, 200)
    assert.equal(p.fleetActionMs, 4957)
  })

  it('labels an older run\'s flood accept p99 and leaves the new fields empty', () => {
    const p = fromHarnessReport(harnessReport('cap-1000devices-1workers', 1000, 1, { workerRss: 1000 }))
    assert.equal(p.actionP99Ms, 20)
    assert.equal(p.actionP99Kind, 'accept')
    assert.equal(p.actionCapacityPerSec, null)
    assert.equal(p.fleetActionMs, null)
  })

  it('keeps the worst repeat run: slowest fleet action, lowest capacity, e2e p99 over accept', () => {
    const [merged] = mergeRepeatRuns([
      fromHarnessReport(withWritePath('cap-1000devices-1workers-r1', 1000, { e2e: 40, capacity: 300, fleet: [5000] })),
      fromHarnessReport(withWritePath('cap-1000devices-1workers-r2', 1000, { e2e: 30, capacity: 200, fleet: [7000] })),
      fromHarnessReport(harnessReport('cap-1000devices-1workers-r3', 1000, 1, { workerRss: 1000 }))
    ])
    assert.equal(merged.fleetActionMs, 7000)
    assert.equal(merged.actionCapacityPerSec, 200)
    assert.equal(merged.actionP99Ms, 40)
    assert.equal(merged.actionP99Kind, 'e2e')
  })

  it('quotes capacity and fleet time from the covering profile and renders them', () => {
    const env = compileEnvelope([
      withWritePath('cap-500devices-1workers', 500, { e2e: 20, capacity: 400, fleet: [2000] }),
      withWritePath('cap-1000devices-1workers', 1000, { e2e: 40, capacity: 200, fleet: [5000] })
    ])
    const rec = sizeSite(parseSiteDescription('750 Avalon miners on a 16-core NVMe server'), env)
    assert.equal(rec.actionP99Ms, 30)
    assert.equal(rec.actionP99Kind, 'e2e')
    assert.equal(rec.actionCapacityPerSec, 200)
    assert.equal(rec.fleetActionMs, 5000)
    const md = renderRecommendation(rec)
    assert.match(md, /\| Action p99 \(submit to done\) \| 30 ms \|/)
    assert.match(md, /\| Kernel action capacity \| 200 actions\/s sustained \|/)
    assert.match(md, /\| Fleet-wide action, all devices done \| 5\.0 s \|/)
  })

  it('counts a fleet-wide run that did not finish instead of dropping it, through merge and render', () => {
    const p = fromHarnessReport(withWritePath('cap-1000devices-1workers', 1000, { fleet: [3361, null] }))
    assert.equal(p.fleetActionMs, 3361, 'the slowest run that finished')
    assert.equal(p.fleetActionIncompleteRuns, 1)
    assert.equal(fromHarnessReport(withWritePath('cap-1000devices-1workers', 1000)).fleetActionIncompleteRuns, 0)
    assert.equal(fromHarnessReport(harnessReport('cap-1000devices-1workers', 1000, 1, { workerRss: 1000 })).fleetActionIncompleteRuns, null, 'older runs')

    const [merged] = mergeRepeatRuns([
      fromHarnessReport(withWritePath('cap-1000devices-1workers-r1', 1000, { fleet: [4000] })),
      fromHarnessReport(withWritePath('cap-1000devices-1workers-r2', 1000, { fleet: [null] }))
    ])
    assert.equal(merged.fleetActionMs, 4000)
    assert.equal(merged.fleetActionIncompleteRuns, 1, 'one failed repeat survives the merge')

    const env = compileEnvelope([withWritePath('cap-1000devices-1workers', 1000, { fleet: [3361, null] })])
    const rec = sizeSite(parseSiteDescription('1000 Avalon miners on a 16-core NVMe server'), env)
    assert.equal(rec.fleetActionIncompleteRuns, 1)
    const md = renderRecommendation(rec)
    assert.match(md, /\| Fleet-wide action, all devices done \| \*\*not reached in 1 run\(s\)\*\*; slowest finished run 3\.4 s \|/)
    assert.doesNotMatch(md, /all devices done \| 3\.4 s/)

    const none = renderRecommendation({ ...rec, fleetActionMs: null })
    assert.match(none, /not reached in 1 run\(s\)\*\*; no run finished/)
  })

  it('does not interpolate an accept p99 into an e2e one', () => {
    const env = compileEnvelope([
      harnessReport('cap-500devices-1workers', 500, 1, { workerRss: 500 }),
      withWritePath('cap-1000devices-1workers', 1000, { e2e: 40 })
    ])
    const rec = sizeSite(parseSiteDescription('750 Avalon miners on a 16-core NVMe server'), env)
    assert.equal(rec.actionP99Ms, 40)
    assert.equal(rec.actionP99Kind, 'e2e')
  })
})
