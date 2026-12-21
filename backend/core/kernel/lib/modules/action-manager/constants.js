'use strict'

const { LIMITS } = require('@tetherto/mdk-protocol/schemas')

const ACTION_NEG_VOTES_THRESHOLD = 1
const PUSH_ACTIONS_BATCH_LIMIT = 5

// Upper bound for Hyperbee key-range scans when re-fetching batch members.
// Actions are keyed by individual push timestamps, so this window must cover
// the full push duration of a batch; results are filtered by batchActionUID.
const BATCH_ACTION_QUERY_WINDOW_MS = 2 * 60 * 1000

// action.query reads. Every store read is bounded: a query reads at most
// opts.limit records (default and most the protocol's 1000), a groupBatch
// request expands at most 200 distinct batches across all its queries (counted
// before any is read), and each expansion pages through its time window, 1000
// records a page, until the window is read whole, so a batch is never answered
// in part. One request reads at most ACTION_QUERY_READ_BUDGET records in all,
// its queries and expansions together (more is ERR_QUERY_READ_BUDGET), so no
// caller can make the Kernel read more than that in one call.
//
// The default is the maximum for this release: a query without opts.limit read
// every record before 1.0, and the answer (one array per type) has no place to
// say it was cut short, so a smaller default would hide history silently.
const ACTION_QUERY_DEFAULT_LIMIT = LIMITS.actionQueryResults
const ACTION_QUERY_MAX_LIMIT = LIMITS.actionQueryResults
const ACTION_QUERY_MAX_GROUP_BATCHES = 200
const BATCH_ACTION_QUERY_SCAN_LIMIT = 1000
const ACTION_QUERY_READ_BUDGET = 25000

module.exports = {
  ACTION_NEG_VOTES_THRESHOLD,
  PUSH_ACTIONS_BATCH_LIMIT,
  BATCH_ACTION_QUERY_WINDOW_MS,
  ACTION_QUERY_DEFAULT_LIMIT,
  ACTION_QUERY_MAX_LIMIT,
  ACTION_QUERY_MAX_GROUP_BATCHES,
  BATCH_ACTION_QUERY_SCAN_LIMIT,
  ACTION_QUERY_READ_BUDGET
}
