'use strict'

// The only metacharacter in a resource, resourceName or verb pattern is `*`,
// which matches any run of characters, `/` included: `miner/*` covers
// `miner/antminer/antminer-a/AM-001`, and `*` alone covers everything.
// Everything else is literal and the match is anchored at both ends.

function compileGlob (pattern) {
  if (pattern === '*') return () => true
  if (!pattern.includes('*')) return (value) => value === pattern
  // Linear matching, never a regex: the value can come from a request body,
  // and `^a.*b.*c$` backtracks quadratically on a long near-miss.
  const parts = pattern.split('*')
  const head = parts[0]
  const tail = parts[parts.length - 1]
  const middle = parts.slice(1, -1).filter((p) => p.length > 0)
  const min = head.length + tail.length + middle.reduce((n, p) => n + p.length, 0)
  return (value) => {
    if (typeof value !== 'string' || value.length < min) return false
    if (!value.startsWith(head) || !value.endsWith(tail)) return false
    let at = head.length
    const end = value.length - tail.length
    for (const part of middle) {
      const found = value.indexOf(part, at)
      if (found === -1 || found + part.length > end) return false
      at = found + part.length
    }
    return true
  }
}

// One matcher for a list of patterns: true when any of them matches.
function compileGlobs (patterns) {
  const matchers = patterns.map(compileGlob)
  return (value) => matchers.some((m) => m(value))
}

module.exports = { compileGlob, compileGlobs }
