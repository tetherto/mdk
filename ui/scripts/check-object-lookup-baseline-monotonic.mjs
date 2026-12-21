/* oxlint-disable no-console */
/**
 * Baseline monotonicity gate for `object-lookup-baseline.json`.
 *
 * `check-object-lookups.mts` trusts the committed baseline: a lookup is
 * "allowed debt" if its entry is in the file. That makes the file itself the
 * bypass — a pull request can add an unguarded `obj[key]`, run the
 * `--update-baseline` the failure message suggests, and pass, because the check
 * only ever compares the tree against the baseline that same PR just rewrote.
 *
 * This closes that hole the way `check-usage-baseline-monotonic.mjs` closes it
 * for the USAGE prop-table baseline, and reuses that script's `diffBaselines`
 * rather than reimplementing the comparison: `violations` as SETS between the
 * PR base and head.
 *   - an entry in head but not in base is an ADD  -> fail
 *   - an entry in base but not in head is a REMOVE -> allowed (a lookup was fixed)
 *   - a swap fails, because it contains an add
 *
 * The set comparison is only correct because entries are one-per-occurrence
 * (`… `, `… #2`, `… #3`), not a `(×n)` count folded into one string. Fixing one
 * of two identical lookups in a file drops `#2` — a removal. Adding a third
 * adds `#3` — an addition. A count suffix would have made both of those look
 * like an unrelated entry appearing, so a *fix* would have failed this gate.
 *
 * Unlike the USAGE step, the CI step that runs this is **not**
 * `continue-on-error`. The USAGE baseline is pre-existing debt being migrated;
 * this one is a gate added with the guard it protects, and a gate that cannot
 * fail is not a gate.
 *
 * Usage:
 *   node check-object-lookup-baseline-monotonic.mjs --base <base.json> --head <head.json>
 *
 * Exit codes: 0 = monotonic (only removals), 1 = one or more adds, 2 = the base
 * or head baseline could not be read or parsed.
 */
import { readFileSync } from 'node:fs'
import process from 'node:process'

import {
  BaselineError,
  diffBaselines,
} from '../packages/react-devkit/scripts/check-usage-baseline-monotonic.mjs'

const BASELINE_RELPATH = 'ui/scripts/object-lookup-baseline.json'

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') out.base = argv[++i]
    else if (argv[i] === '--head') out.head = argv[++i]
  }
  return out
}

function read(label, path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (err) {
    throw new BaselineError(`${label} baseline could not be read at ${path}: ${err.message}`)
  }
}

const { base, head } = parseArgs(process.argv.slice(2))
if (!base || !head) {
  console.error(
    'usage: check-object-lookup-baseline-monotonic.mjs --base <base.json> --head <head.json>',
  )
  process.exit(2)
}

let added
let removed
try {
  ;({ added, removed } = diffBaselines(read('base', base), read('head', head)))
} catch (err) {
  if (err instanceof BaselineError) {
    console.log('### Object-lookup baseline monotonicity: error\n')
    console.log(err.message)
    process.exit(2)
  }
  throw err
}

const lines = ['### Object-lookup baseline monotonicity', '']
if (added.length) {
  lines.push(`❌ ${added.length} lookup(s) added to \`${BASELINE_RELPATH}\`:`, '')
  for (const entry of added) lines.push(`- \`${entry}\``)
  lines.push(
    '',
    'The baseline may only shrink. An entry added here legitimises a new plain-object lookup',
    'keyed by an unbounded string, or hides one new lookup behind one removal. `constructor`,',
    '`toString`, `valueOf` and `__proto__` all resolve on a plain object, truthy, so `??` and',
    '`||` never reach the default. Guard the read with `Object.hasOwn(obj, key)`, or build the',
    'object with `Object.create(null)`, rather than baselining it.',
  )
} else {
  lines.push(`✅ No lookups added. Removed ${removed.length}.`)
}
console.log(lines.join('\n'))
process.exit(added.length ? 1 : 0)
