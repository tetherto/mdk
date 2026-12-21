'use strict'

// Repro fixture: paging `action.query` with `cursor: true` and
// `groupBatch: true` over a batch whose members straddle a page boundary.
// Before the fix the batch came back whole on both pages, so a caller that
// appends pages counted it twice; an ungrouped record sitting between the
// limit and the batch's last member is the other half of the problem, since
// a cursor that simply jumped the batch would step over it.
//
//   node repro-group-batch-paging.js
//
// Prints each page, then PASS or FAIL. Needs no stack and no store: the
// action approver here is a plain generator over a fixed list of records,
// honouring the range and limit as the real one does.

const { ActionManager } = require('../../lib/modules/action-manager')

// id 1002 belongs to no batch, and 1003 is the batch's last member: both sit
// past where a limit of 2 stops.
const ENTRIES = [
  { id: 1000, batchActionUID: '1000-a', payload: [[], {}, []] },
  { id: 1001, batchActionUID: '1000-a', payload: [[], {}, []] },
  { id: 1002, payload: [[], {}, []] },
  { id: 1003, batchActionUID: '1000-a', payload: [[], {}, []] }
]

function store (entries) {
  return async function * (type, range, opts = {}) {
    const r = range || {}
    const hits = entries.filter((e) =>
      (r.gt === undefined || e.id > r.gt) && (r.gte === undefined || e.id >= r.gte) &&
      (r.lt === undefined || e.id < r.lt) && (r.lte === undefined || e.id <= r.lte))
    for (const entry of hits.slice(0, opts.limit)) yield JSON.parse(JSON.stringify(entry))
  }
}

async function main () {
  const manager = new ActionManager({ actionApprover: { query: store(ENTRIES) }, actionCaller: {}, store: {} })
  const page = (filter) => manager.queryActions({
    cursor: true,
    groupBatch: true,
    queries: [{ type: 'done', filter, opts: { limit: 2 } }]
  })

  const seen = []
  let filter = {}
  for (let n = 1; n <= 5; n++) {
    const res = await page(filter)
    const entries = res.actions.done.map((a) => a.batchActionUID ?? `action ${a.id}`)
    console.log(`page ${n}: ${JSON.stringify(entries)}  next=${res.next.done}`)
    seen.push(...entries)
    if (res.next.done === null) break
    filter = { gt: res.next.done }
  }

  const batches = seen.filter((e) => e === '1000-a')
  const problems = []
  if (batches.length !== 1) problems.push(`batch 1000-a came back ${batches.length} times, expected once`)
  if (!seen.includes('action 1002')) problems.push('the ungrouped action 1002 was never answered')

  console.log('')
  if (problems.length) {
    for (const p of problems) console.log(`FAIL: ${p}`)
    process.exit(1)
  }
  console.log('PASS: every batch once, and no record stepped over')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
