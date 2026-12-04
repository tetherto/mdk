'use strict'

const isMapping = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// Mappings merge key by key, at any depth; anything else (arrays included)
// in the override replaces the base value whole. An own `__proto__` key (the
// yaml parser yields one) is skipped: assigning it would swap out's prototype.
function deepMerge (base, override) {
  const out = { ...base }
  for (const [k, v] of Object.entries(override)) {
    if (k === '__proto__') continue
    out[k] = isMapping(v) && isMapping(out[k]) ? deepMerge(out[k], v) : v
  }
  return out
}

module.exports = { isMapping, deepMerge }
