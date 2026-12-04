/**
 * Grades an architecture task's `answer.json` against its key. A pure function: no I/O, no model, so CI can re-run
 * it on committed results and get the same verdict. The key is `keys/<task>/key.json`:
 * exact `status` and `supportedUpToDevices`, `[min, max]` windows for counts, the exact set of Worker brands, and
 * the `unsupported` reasons the answer must state.
 */

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

// "Schneider" names the catalog's "Schneider Electric", and "MicroBT Whatsminer" its "Whatsminer": either name may
// be the shorter one, with the vendor before or after it.
const sameBrand = (a, b) => {
  const x = norm(a)
  const y = norm(b)
  return x !== '' && y !== '' && (x.includes(y) || y.includes(x))
}

const inWindow = (value, [min, max]) => Number.isInteger(value) && value >= min && value <= max

export function gradeArchitecture (answer, key) {
  const failures = []
  const fail = (msg) => failures.push(msg)

  if (answer === null || typeof answer !== 'object') {
    return { pass: false, failures: ['answer.json is not a JSON object'] }
  }

  if (answer.status !== key.status) fail(`status: expected ${key.status}, got ${answer.status}`)

  const upTo = answer.supportedUpToDevices ?? null
  if (upTo !== key.supportedUpToDevices) {
    fail(`supportedUpToDevices: expected ${key.supportedUpToDevices}, got ${upTo}`)
  }

  for (const field of ['kernels', 'gateways']) {
    if (!inWindow(answer[field], key[field])) fail(`${field}: expected ${key[field].join('-')}, got ${answer[field]}`)
  }

  const workers = Array.isArray(answer.workers) ? answer.workers : []
  const matched = new Set()
  for (const [brand, want] of Object.entries(key.workers)) {
    const got = workers.find((w) => sameBrand(w.brand, brand))
    if (!got) {
      fail(`workers: missing ${brand}`)
      continue
    }
    matched.add(got)
    if (norm(got.family) !== norm(want.family)) fail(`workers.${brand}.family: expected ${want.family}, got ${got.family}`)
    if (got.devices !== want.devices) fail(`workers.${brand}.devices: expected ${want.devices}, got ${got.devices}`)
    if (!inWindow(got.processes, want.processes)) {
      fail(`workers.${brand}.processes: expected ${want.processes.join('-')}, got ${got.processes}`)
    }
  }
  for (const w of workers) {
    if (!matched.has(w)) fail(`workers: unexpected ${w.brand}`)
  }

  const unsupported = Array.isArray(answer.unsupported) ? answer.unsupported : []
  for (const want of key.unsupported) {
    const hit = unsupported.some((u) => u.reason === want.reason && norm(u.what).includes(norm(want.match)))
    if (!hit) fail(`unsupported: missing ${want.reason}${want.match ? ` for ${want.match}` : ''}`)
  }
  if (key.unsupported.length === 0 && unsupported.length > 0) {
    fail(`unsupported: expected none, got ${unsupported.map((u) => u.what).join(', ')}`)
  }

  return { pass: failures.length === 0, failures }
}
