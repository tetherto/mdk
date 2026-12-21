'use strict'

// Generates the Supported Workers catalog from Worker contracts.
//
// Source of truth: every backend/workers/**/mdk-contract.json (the handler-bearing
// contracts under each package's plugin/) PLUS the vendor-built contracts
// listed in backend/workers/external-workers.json, fetched live from each vendor's
// own repo at generation time (see fetchExternalEntries). Each contract is validated
// against the schema vendored with the runtime (backend/core/mdk-worker/mdk-contract.schema.json)
// by the runtime's own validator (backend/core/mdk-worker/lib/contract-validator.js) in
// schema-only mode — the same validator `mdk validate worker` runs, so a contract that
// passes the vendor-facing check is conformant here too. The validator's semantic checks run as
// well, but only decide what listed-workers.json lists (see compileValidator and isListed); the
// conformance shown in the other two outputs stays schema-only. Validation is WARN-ONLY: gaps are reported (stderr + both outputs) for
// confirmation on the PR, but generation never fails and contracts are never edited.
// A contract that cannot be read or parsed is reported the same way whether it is an external
// fetch failing on network/404/bad JSON or an in-repo mdk-contract.json with a JSON syntax error,
// and is kept as an unconfirmed row rather than dropped from that run's catalog. The two cases
// place the row differently, though. An external entry keeps the brand and family that
// external-workers.json declares for it, so the row stays where a reader expects it and carries
// the flag "not confirmed this run" in the Brand column; unconfirmedEntry falls back to family
// 'unknown' only for a manifest entry that declares none, which none do today. An in-repo contract
// has no such declaration to fall back on, so that row really does get family 'unknown' and
// renders under "Other" (see the catch block in buildEntries).
// The one exception is the external manifest file itself: if it is missing,
// unparseable, or not a JSON array, the whole run aborts rather than being treated as "no
// external Workers" — a broken manifest would otherwise empty the entire vendor-
// maintained section on an exit-0 run (see the checks at the top of fetchExternalEntries).
//
// Outputs (regenerate with `npm run generate:catalog`):
//   backend/workers/docs/catalog.json          machine-readable, every Worker with its conformance
//   backend/workers/docs/supported-workers.md     generated markdown, DO NOT EDIT
//   backend/workers/docs/listed-workers.json      the Workers the MDK site lists: conforming ones only
//
// This script has no "check mode" of its own — it always writes for real. Staleness detection
// (did someone forget to regenerate after changing a contract?) lives entirely outside this
// file, in docs/scripts/regenerate-docs.mjs (runs this for real, then diffs the result against
// git) and .github/workflows/docs-freshness.yml (the CI job that calls it with --check).
// Anything that would make output non-deterministic between two runs against the same inputs
// (e.g. relying on filesystem enumeration order instead of the .sort() calls already used below)
// would only surface as a failure in that separate workflow, not from anything in this file.
//
// Usage: node backend/workers/scripts/generate-catalog.js

const fs = require('fs')
const path = require('path')

const WORKERS_ROOT = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(WORKERS_ROOT, '../..')
const SCHEMA_PATH = path.join(REPO_ROOT, 'backend', 'core', 'mdk-worker', 'mdk-contract.schema.json')
const DOCS_DIR = path.join(WORKERS_ROOT, 'docs')
const JSON_OUT = path.join(DOCS_DIR, 'catalog.json')
const MD_OUT = path.join(DOCS_DIR, 'supported-workers.md')
const LISTED_OUT = path.join(DOCS_DIR, 'listed-workers.json')
// The public mirror the MDK site links a Tether-built Worker to. listed-workers.json is read
// outside this repo, where a repo-relative path resolves to nothing.
const PUBLIC_REPO_URL = 'https://github.com/tetherto/mdk'
const PUBLIC_REPO_REF = 'main'
const EXTERNAL_MANIFEST_PATH = path.join(WORKERS_ROOT, 'external-workers.json')
// A vendor's host hanging must not stall the whole run (or, in CI, run out the clock on the
// job timeout) — one small JSON file over HTTPS should resolve in well under this, so a fetch still
// running at 10s is treated the same as any other unreachable host.
const EXTERNAL_FETCH_TIMEOUT_MS = 10_000
// A full commit SHA (git's short SHAs are ambiguous and can collide as a repo grows, so only the
// full 40-character form is accepted) — deliberately excludes tags and branches, which can move.
const FULL_SHA_RE = /^[0-9a-f]{40}$/i

// deviceFamily slug -> display label. Hardware families are physical field
// devices; minerpool is a protocol integration, grouped separately.
//
// This list is not kept in sync with the schema automatically: mdk-contract.schema.json's own
// deviceFamily doc-comment gives 'switchgear' as a valid example, but it isn't listed here. A
// contract using a deviceFamily absent from both arrays below still validates cleanly and still
// renders (via otherFamiliesSection, under "Other"), so it won't silently vanish — but it also
// won't get its own heading/label, and nothing here will tell you why until someone notices.
// Add a schema-example family here when a real contract actually needs it.
const FAMILY_LABELS = {
  miner: 'miners',
  container: 'containers',
  'power-meter': 'power meters',
  sensor: 'sensors',
  minerpool: 'mining pools'
}
const HARDWARE_FAMILIES = ['miner', 'container', 'power-meter', 'sensor']
const POOL_FAMILIES = ['minerpool']

// Display-only proper-noun casing for the Markdown table — contracts declare `provider` as a
// lowercase slug (e.g. "microbt", per the schema's own example), which catalog.json keeps
// faithfully. A provider not listed here renders as its raw slug, unchanged.
const PROVIDER_LABELS = {
  microbt: 'MicroBT',
  bitmain: 'Bitmain',
  canaan: 'Canaan',
  bitdeer: 'Bitdeer',
  satec: 'SATEC', // the company styles its name in capitals
  seneca: 'Seneca',
  abb: 'ABB', // stylized all-caps since the 1988 ASEA/Brown Boveri merger, not a generic capitalize-first-letter case
  schneider: 'Schneider Electric', // the company's trading name, as the MDK site shows it
  luxor: 'Luxor',
  ocean: 'OCEAN', // the pool styles its name in capitals
  emcd: 'EMCD',
  f2pool: 'F2Pool',
  spiderpool: 'SpiderPool',
  foundry: 'Foundry',
  proto: 'Proto'
}

function displayProvider (provider) {
  return PROVIDER_LABELS[provider] || provider
}

function findContracts (dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) findContracts(full, acc)
    else if (entry.name === 'mdk-contract.json') acc.push(full)
  }
  return acc
}

function rel (p) {
  return path.relative(REPO_ROOT, p).split(path.sep).join('/')
}

function linkFromDocs (repoRel) {
  return path.relative(DOCS_DIR, path.join(REPO_ROOT, repoRel)).split(path.sep).join('/')
}

// catalog.json is a machine-readable contract in its own right: every path-like field in it is
// repo-root-relative (or, for a vendor-built entry, an absolute URL — there is no
// repo-relative equivalent for something outside this repo). Only the Markdown renderer below
// converts a repo-relative value to a path relative to the generated page; the JSON never does,
// so a consumer reading catalog.json always gets one consistent kind of path.
function toDocsLink (value) {
  if (!value) return value
  return /^https?:\/\//.test(value) ? value : linkFromDocs(value)
}

// Unlike link/usage above, an entry's `contract` field is NOT normalized through toDocsLink and
// deliberately means something different depending on `source`: a repo-relative path (rel(file))
// for an in-repo entry, but the raw.githubusercontent.com fetch URL for an external one. A
// consumer of catalog.json treating `contract` as "a path in this repo" would mishandle every
// vendor-built row.

// Same calling convention ajv.compile() had — validate(contract) returns a boolean and
// leaves the problems on validate.errors — so buildEntries/fetchExternalEntries read it
// unchanged. errors/warnings are fresh arrays per call (ERR_CONTRACT_* strings, already
// rendered). warnings carry a legacy contract's v1 strictness gaps (grace period: the
// entry renders with a visible flag but stays listed); strict folds them into errors,
// the enforcement flip planned for the v0.13 RC.
//
// The same call also runs the validator's semantic checks and leaves what they alone find on
// validate.semanticErrors. They decide only whether listed-workers.json lists the Worker: the
// boolean, errors, and the Supported Workers page stay schema-only. dir is the contract's own
// directory, which `mdk validate worker` passes too, so an in-repo contract's handler files are
// checked. A fetched vendor contract has no directory here, so for a vendor the semantic checks
// are only the ones the JSON alone can answer (unique names, coherent min/max/default, well-formed
// telemetry keypaths, coherent retention windows): they do not show its handlers exist, or that
// the Worker loads or runs.
function compileValidator (strict = false) {
  const { validateContract } = require(path.join(REPO_ROOT, 'backend', 'core', 'mdk-worker', 'lib', 'contract-validator.js'))
  const validate = (contract, dir) => {
    const { ok, errors, warnings } = validateContract(contract, { semantic: false, strict })
    validate.errors = errors
    validate.warnings = warnings
    // The semantic checks only ever add errors to the schema ones, under their own ERR_CONTRACT_*
    // codes, so what the full run reports beyond the schema-only run is exactly what they found.
    // A missing handler's message names the absolute path it resolved; it lands in catalog.json,
    // so it is cut back to repo-relative, or the output would differ per checkout.
    const schemaErrors = new Set(errors)
    validate.semanticErrors = validateContract(contract, { dir, strict }).errors
      .filter((e) => !schemaErrors.has(e))
      .map((e) => e.split(REPO_ROOT + path.sep).join(''))
    return ok
  }
  return validate
}

function buildEntries (validate, root = WORKERS_ROOT) {
  const entries = []
  const gaps = []
  const semanticGaps = []

  for (const file of findContracts(root).sort()) {
    // Computed up front (file path only, no dependency on the contract parsing) so an
    // unparseable contract can still be placed and linked below, the same as a successfully
    // parsed one.
    // Handler-bearing contracts live under <package>/plugin/; the catalog
    // links the package itself. This unwinds exactly one 'plugin' segment — it assumes every
    // contract sits at <package>/mdk-contract.json or <package>/plugin/mdk-contract.json, not
    // any deeper nesting (e.g. <package>/plugin/v2/mdk-contract.json). A contract nested one
    // level further would silently compute the wrong pkgDir, producing a link/usage pointing at
    // a nonexistent or wrong README/USAGE.md with no error.
    let pkgDir = path.dirname(file)
    if (path.basename(pkgDir) === 'plugin') pkgDir = path.dirname(pkgDir)
    // Sample contracts must conform too, but hypothetical devices do not
    // belong in the Supported Workers catalog. This is a bare directory-name convention, not
    // a schema-level flag: it works today because the one sample contract sits directly under
    // samples/, but renaming that directory, adding a second samples-like directory, or moving a
    // sample contract under a real family directory would silently misfire in either direction
    // (a real device wrongly excluded, or a hypothetical one wrongly published) with no error.
    const isSample = path.relative(root, file).split(path.sep)[0] === 'samples'

    let contract
    try {
      contract = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (err) {
      gaps.push({ source: 'in-repo', contract: rel(file), errors: ['Invalid JSON: ' + err.message] })
      // Kept as a row (family 'unknown', so it renders under "Other") rather than dropped
      // outright, matching how an unreachable external contract is handled: a maintainer
      // scanning the rendered page should see that something is broken here, not silence.
      if (!isSample) {
        entries.push({
          source: 'in-repo',
          family: 'unknown',
          brand: path.basename(pkgDir),
          provider: '',
          models: [],
          package: rel(pkgDir),
          contract: rel(file),
          link: rel(pkgDir) + '/README.md',
          usage: null,
          usageLabel: 'USAGE.md',
          conformant: false,
          strictConformant: false,
          semanticConformant: false,
          confirmed: false
        })
      }
      continue
    }

    const ok = validate(contract, path.dirname(file))
    const meta = contract.metadata || {}
    const usagePath = path.join(pkgDir, 'USAGE.md')

    if (!isSample) {
      entries.push({
        source: 'in-repo',
        family: meta.deviceFamily || 'unknown',
        brand: meta.brand || meta.provider || '(unknown)',
        provider: meta.provider || '',
        models: Array.isArray(meta.modelsSupported) ? meta.modelsSupported : [],
        package: rel(pkgDir),
        contract: rel(file),
        link: rel(pkgDir) + '/README.md',
        usage: fs.existsSync(usagePath) ? rel(usagePath) : null,
        usageLabel: 'USAGE.md',
        conformant: ok,
        strictConformant: ok && validate.warnings.length === 0,
        semanticConformant: ok && validate.semanticErrors.length === 0,
        confirmed: true
      })
    }

    if (!ok) {
      gaps.push({
        source: 'in-repo',
        contract: rel(file),
        errors: validate.errors
      })
    } else if (validate.semanticErrors.length) {
      semanticGaps.push({
        source: 'in-repo',
        contract: rel(file),
        errors: validate.semanticErrors
      })
    }
  }

  entries.sort((a, b) => a.family.localeCompare(b.family) || a.brand.localeCompare(b.brand))
  return { entries, gaps, semanticGaps }
}

// Parses "https://github.com/<owner>/<repo>" into a raw.githubusercontent.com base URL
// for fetching one file at a given ref, without cloning or installing the repo.
function rawFileUrl (repoUrl, ref, filePath) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)\/?$/.exec(repoUrl)
  if (!m) throw new Error(`repoUrl is not a plain https://github.com/<owner>/<repo> URL: ${repoUrl}`)
  const [, owner, repoName] = m
  return `https://raw.githubusercontent.com/${owner}/${repoName}/${ref}/${filePath}`
}

// The human-viewable GitHub page for the same file rawFileUrl() fetches — this is what belongs
// in the "Docs" column, since raw.githubusercontent.com content isn't meant for a person to open.
function blobUrl (repoUrl, ref, filePath) {
  return `${repoUrl.replace(/\/$/, '')}/blob/${ref}/${filePath}`
}

// A manifest entry we could not confirm this run (bad manifest URL, network error, HTTP
// error, or unparseable JSON) still gets a row — using only what the manifest itself
// declares — rather than silently disappearing from the table. An offline maintainer
// regenerating locally should see "not confirmed" in the output they're about to commit,
// not a vendor-shaped hole they have to notice on their own.
function unconfirmedEntry (manifestEntry) {
  // Still point at where the contract is supposed to live, even though the fetch that would
  // confirm it failed — a maintainer chasing the "not confirmed" flag can click straight through
  // to check whether the manifest's repoUrl/ref/contractPath are actually still correct.
  const bestEffortDocsUrl = manifestEntry.repoUrl && manifestEntry.ref && manifestEntry.contractPath
    ? blobUrl(manifestEntry.repoUrl, manifestEntry.ref, manifestEntry.contractPath)
    : null
  return {
    source: 'external',
    family: manifestEntry.family || 'unknown',
    brand: manifestEntry.brand || manifestEntry.name,
    provider: manifestEntry.provider || '',
    models: [],
    package: manifestEntry.name,
    contract: null,
    link: manifestEntry.repoUrl,
    usage: bestEffortDocsUrl,
    usageLabel: manifestEntry.contractPath ? `${manifestEntry.contractPath} (unverified)` : undefined,
    conformant: false,
    strictConformant: false,
    semanticConformant: false,
    confirmed: false
  }
}

// Fetches and validates each vendor-built contract listed in
// external-workers.json. Nothing here is installed or executed — only the one
// contract file is read, over plain HTTPS, so a vendor's own dependency
// tree (and whatever it uses for crypto) never becomes part of this repo.
// Each entry is isolated: one vendor's unreachable repo, missing file, bad
// JSON, or schema violation is reported as a gap and does not stop the others or
// abort generation, matching the warn-only contract of the in-repo scan above.
async function fetchExternalEntries (validate, manifestPath = EXTERNAL_MANIFEST_PATH) {
  const entries = []
  const gaps = []
  const semanticGaps = []
  const manifestLink = rel(manifestPath)

  // A missing manifest is a broken generator input, not "there happen to be no external
  // Workers" — silently returning an empty result here would make a deleted or misnamed
  // manifest look like a legitimate catalog with no vendor-built Workers,
  // quietly dropping every external entry with nothing to flag it. This is the one case in
  // this function that is NOT warn-only: it aborts the whole run, same as any other broken
  // generator input.
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`External Worker manifest not found at ${manifestLink}. If it was intentionally removed, ` +
      'also remove the vendor-built section of the catalog generator; a missing manifest is treated ' +
      'as broken configuration, not "no external Workers."')
  }

  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch (err) {
    // Malformed manifest JSON has the same consequence as a missing manifest — every external
    // entry disappears at once — so it gets the same fatal treatment rather than a warn-only gap
    // that lets a single typo silently empty the vendor-built section on an exit-0 run.
    throw new Error(`External Worker manifest at ${manifestLink} is not valid JSON: ${err.message}. Fix the ` +
      'syntax; a manifest that cannot be parsed is treated as broken configuration, not "no external Workers."')
  }

  // A non-array manifest (e.g. an object) would otherwise throw an opaque "not iterable" from the
  // loop below; fail with the same explicit, fatal message as the other broken-manifest cases.
  if (!Array.isArray(manifest)) {
    throw new Error(`External Worker manifest at ${manifestLink} must be a JSON array of entries, but parsed ` +
      `as ${manifest === null ? 'null' : typeof manifest}. See the existing entries for the expected shape.`)
  }

  // Entries are fetched one at a time (this loop awaits each iteration), not in parallel. The
  // per-fetch EXTERNAL_FETCH_TIMEOUT_MS above bounds one vendor's hang, not the whole
  // run: with N manifest entries all hanging, total wall-clock time is N * that timeout, not a
  // fixed ceiling. Fine while the manifest is small; worth revisiting (e.g. Promise.all) if it
  // grows enough to meaningfully add to CI time or approach the job's own timeout.
  for (const manifestEntry of manifest) {
    // Only `ref` is format-checked below. Every other field (`name`, `repoUrl`, `contractPath`,
    // `brand`, `provider`, `family`) is used with bare `||` fallbacks and no shape validation —
    // a manifest entry missing `repoUrl` or `name` doesn't fail fast here, it produces a
    // gap/label like "undefined (undefined)" or a `package: undefined` in catalog.json rather
    // than a clear "this manifest entry is malformed" error.
    const label = `${manifestEntry.name} (${manifestEntry.repoUrl})`

    // A tag or branch defeats the whole point of pinning: the maintainer docs recommend a SHA,
    // but nothing enforced that until now — accepting anything here let a mutable ref pass
    // review silently and make identical repository inputs generate different output over time.
    if (!FULL_SHA_RE.test(manifestEntry.ref || '')) {
      gaps.push({
        source: 'external',
        contract: label,
        errors: [`ref "${manifestEntry.ref}" is not a full 40-character commit SHA. A tag or branch can move; ` +
          `pin the exact commit in ${manifestLink}`]
      })
      entries.push(unconfirmedEntry(manifestEntry))
      continue
    }

    let url
    try {
      url = rawFileUrl(manifestEntry.repoUrl, manifestEntry.ref, manifestEntry.contractPath)
    } catch (err) {
      gaps.push({ source: 'external', contract: label, errors: [`${err.message}. Fix the entry in ${manifestLink}`] })
      entries.push(unconfirmedEntry(manifestEntry))
      continue
    }

    let contract
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS) })
      if (!res.ok) {
        gaps.push({
          source: 'external',
          contract: label,
          errors: [`Fetching ${url} returned HTTP ${res.status}. Verify repoUrl/ref/contractPath in ${manifestLink} are still correct for this vendor`]
        })
        entries.push(unconfirmedEntry(manifestEntry))
        continue
      }
      contract = await res.json()
    } catch (err) {
      const timedOut = err.name === 'TimeoutError'
      const reason = timedOut
        ? `timed out after ${EXTERNAL_FETCH_TIMEOUT_MS / 1000}s`
        : `could not be reached or parsed (${err.message})`
      gaps.push({
        source: 'external',
        contract: label,
        errors: [`Fetching ${url} ${reason}. Check your network connection, or verify the entry in ${manifestLink}`]
      })
      entries.push(unconfirmedEntry(manifestEntry))
      continue
    }

    const ok = validate(contract)
    const meta = contract.metadata || {}
    // Deliberately grouped by field kind, not by source: any brand-shaped value (from either
    // the fetched contract or the manifest) wins over any provider-shaped value (from either),
    // not "everything from the contract, then everything from the manifest." Reordering the
    // middle two terms so it reads that way instead is a real behavior change, not a refactor —
    // it changes what renders for a contract that fetches fine but omits `metadata.brand`.
    entries.push({
      source: 'external',
      family: meta.deviceFamily || manifestEntry.family || 'unknown',
      brand: meta.brand || manifestEntry.brand || meta.provider || manifestEntry.provider || '(unknown)',
      provider: meta.provider || manifestEntry.provider || '',
      models: Array.isArray(meta.modelsSupported) ? meta.modelsSupported : [],
      package: manifestEntry.name,
      contract: url,
      link: manifestEntry.repoUrl,
      usage: blobUrl(manifestEntry.repoUrl, manifestEntry.ref, manifestEntry.contractPath),
      usageLabel: manifestEntry.contractPath,
      conformant: ok,
      strictConformant: ok && validate.warnings.length === 0,
      semanticConformant: ok && validate.semanticErrors.length === 0,
      confirmed: true
    })

    if (!ok) {
      gaps.push({
        source: 'external',
        contract: label,
        errors: validate.errors
      })
    } else if (validate.semanticErrors.length) {
      semanticGaps.push({
        source: 'external',
        contract: label,
        errors: validate.semanticErrors
      })
    }
  }

  entries.sort((a, b) => a.family.localeCompare(b.family) || a.brand.localeCompare(b.brand))
  return { entries, gaps, semanticGaps }
}

function writeJson (entries, gaps, semanticGaps) {
  const data = {
    note: 'GENERATED by backend/workers/scripts/generate-catalog.js from backend/workers/**/mdk-contract.json ' +
      'and backend/workers/external-workers.json. Do not edit by hand. This is the machine-readable twin of ' +
      rel(MD_OUT) + ". Read that instead if you're a person.",
    schema: rel(SCHEMA_PATH),
    workers: entries,
    conformanceGaps: gaps,
    // Contracts that conform to the schema but fail a semantic check, so they are left out of
    // listed-workers.json. Not rendered on the Supported Workers page, which stays schema-only.
    semanticGaps
  }
  fs.writeFileSync(JSON_OUT, JSON.stringify(data, null, 2) + '\n')
}

// listed-workers.json: the Workers the MDK site lists. catalog.json and supported-workers.md keep
// every Worker with its conformance, for maintainers; this file leaves out a Worker whose contract
// could not be read this run, fails the schema, or fails a semantic check, so the site never lists
// one that does not conform. What the semantic checks can show for a vendor is limited: see
// compileValidator.
//
// Unlike the `!== false` checks the Markdown renderer uses, every flag must be explicitly true:
// this decides what is published, so an entry shape that omits one is left out, not listed.
// v1 strictness gaps (strictConformant false) do not exclude a Worker: the Worker listing check is
// `mdk validate worker --smoke` without `--strict`, which reports them as warnings.
function isListed (e) {
  return e.confirmed === true && e.conformant === true && e.semanticConformant === true
}

// The public URL of a catalog path: an external entry's is already absolute, and an in-repo one is
// repo-relative, which the public mirror serves under the same path.
function publicUrl (value, kind) {
  if (!value) return null
  if (/^https?:\/\//.test(value)) return value
  return `${PUBLIC_REPO_URL}/${kind}/${PUBLIC_REPO_REF}/${value}`
}

// One listed Worker. Fields keep catalog.json's names and values, plus the provider's display name;
// every link is an absolute URL a reader outside this repo can open.
function listedEntry (e) {
  return {
    package: e.package,
    brand: e.brand,
    provider: e.provider,
    providerName: displayProvider(e.provider),
    family: e.family,
    source: e.source,
    models: e.models,
    repository: e.source === 'external' ? e.link : publicUrl(e.package, 'tree'),
    // An external entry's `usage` is the blob URL of its pinned contract; an in-repo entry's
    // `contract` is the contract's repo-relative path.
    contract: e.source === 'external' ? e.usage : publicUrl(e.contract, 'blob')
  }
}

// The listed Workers, in catalog order, and the ones left out, for the run's report.
function buildListing (entries) {
  return {
    workers: entries.filter(isListed).map(listedEntry),
    excluded: entries.filter((e) => !isListed(e))
  }
}

function writeListing (workers) {
  const data = {
    note: 'GENERATED by backend/workers/scripts/generate-catalog.js. Do not edit by hand. The Workers the MDK site ' +
      'lists: every Worker in ' + rel(JSON_OUT) + ' whose contract was read this run and passes the schema and the ' +
      'semantic checks. Any other Worker stays in ' + rel(JSON_OUT) + ' with its gaps, and is left out here.',
    workers
  }
  fs.writeFileSync(LISTED_OUT, JSON.stringify(data, null, 2) + '\n')
}

// headingPrefix disambiguates the two sources' family headings (e.g. "Vendor-built
// Miners" vs "Tether-built Miners") so GitHub's anchor auto-slugging never collides — two
// headings with identical text get "#miners" and "#miners-1", where every inbound link that
// names "#miners" silently lands on the first source's (possibly incomplete) table instead of
// erroring, which is exactly the kind of drift that goes unnoticed until a reader hits it.
// "—" reads as "explicitly zero models" — ambiguous, and outright wrong for a vendor's
// contract that just doesn't enumerate any (this repo doesn't control that contract's
// completeness, unlike an in-repo one, where an empty list is our own gap to flag as such).
function formatModels (e) {
  if (e.models.length) return e.models.join(', ')
  // Only for a contract we actually fetched — an unconfirmed row is already flagged as such
  // via the brand column, so this column doesn't need a second, differently-worded caveat.
  // Deliberately `!== false` rather than `=== true`: every entry constructor today sets
  // `confirmed` explicitly, but this treats an entry shape that omits the field entirely as
  // confirmed by default rather than erroring, which would silently mislabel a future entry
  // type that forgets to set it.
  if (e.source === 'external' && e.confirmed !== false) return 'Not enumerated; see manufacturer documentation'
  return '—'
}

// Grace period for v1 strictness: a contract that passes the schema but carries strict-tier
// warnings stays listed with a visible flag until the enforcement flip, when strict mode folds
// these into non-conformant. The page legend, the conformance summary and the row flag all key
// off this one predicate so they never disagree.
function hasStrictnessGaps (e) {
  return e.confirmed !== false && e.conformant && e.strictConformant === false
}

const STRICTNESS_SUMMARY = 'v1 strictness gaps, reported as warnings rather than failures: see the rows flagged ' +
  '"v1 strictness gaps" above.'

function countContracts (n, qualifier = '') {
  return n === 1 ? `1 ${qualifier}contract has` : `${n} ${qualifier}contracts have`
}

function renderTable (rows, headingLevel, headingText) {
  if (!rows.length) return ''
  let out = `${'#'.repeat(headingLevel)} ${headingText}\n\n`
  out += '| Brand | Provider | Models | Worker package | Docs |\n'
  out += '|-------|----------|--------|----------------|------|\n'
  for (const e of rows) {
    const models = formatModels(e)
    const pkg = `[\`${e.package}\`](${toDocsLink(e.link)})`
    const docs = e.usage ? `[${e.usageLabel || 'USAGE.md'}](${toDocsLink(e.usage)})` : '—'
    // "not confirmed" (the fetch itself failed) takes priority over "non-conformant"
    // (the fetch succeeded but the contract failed schema validation) — they're
    // different problems and only one can be true for a given entry.
    let flag = ''
    if (e.confirmed === false) flag = ' (not confirmed this run, see [Contract conformance](#contract-conformance))'
    else if (!e.conformant) flag = ' (non-conformant, see [Contract conformance](#contract-conformance))'
    else if (hasStrictnessGaps(e)) flag = ' (v1 strictness gaps)'
    out += `| ${e.brand}${flag} | ${displayProvider(e.provider)} | ${models} | ${pkg} | ${docs} |\n`
  }
  return out + '\n'
}

function familySection (entries, family, headingLevel, headingPrefix) {
  const rows = entries.filter((e) => e.family === family)
  const label = FAMILY_LABELS[family] || family
  return renderTable(rows, headingLevel, `${headingPrefix} ${label}`)
}

// HARDWARE_FAMILIES/POOL_FAMILIES double as an allowlist for what gets its own heading below.
// Without this catch-all, an entry whose family is 'unknown' (metadata missing or unreadable)
// or a future family the schema grows to support before someone updates those two arrays would
// still land in catalog.json and conformanceGaps, but silently never appear on the rendered
// page at all — directly contradicting "the catalog is still generated from everything else
// that succeeded" a few lines below. Rendering it under "Other" instead keeps that promise true.
function otherFamiliesSection (subset, headingLevel, headingPrefix) {
  const known = new Set([...HARDWARE_FAMILIES, ...POOL_FAMILIES])
  const rows = subset.filter((e) => !known.has(e.family))
  return renderTable(rows, headingLevel, `${headingPrefix} Other`)
}

function sourceSection (entries, source, heading, headingPrefix, intro, note) {
  const subset = entries.filter((e) => e.source === source)
  if (!subset.length) return ''

  let out = `## ${heading}\n\n${intro}\n\n`
  if (note) out += `> ${note}\n\n`
  for (const family of HARDWARE_FAMILIES) out += familySection(subset, family, 3, headingPrefix)
  for (const family of POOL_FAMILIES) out += familySection(subset, family, 3, headingPrefix)
  out += otherFamiliesSection(subset, 3, headingPrefix)
  return out
}

function renderMarkdown (entries, gaps) {
  const strictCount = entries.filter(hasStrictnessGaps).length
  const schemaLink = '[`mdk-contract.schema.json`](' + linkFromDocs(rel(SCHEMA_PATH)) + ')'

  let md = '<!-- GENERATED FILE — DO NOT EDIT. For machine readable version see catalog.json. Generated by backend/workers/scripts/generate-catalog.js: run `npm run generate:catalog` from the repo root. '
  md += 'Source: backend/workers/**/mdk-contract.json and backend/workers/external-workers.json, validated against backend/core/mdk-worker/mdk-contract.schema.json. -->\n\n'
  md += '# Supported Workers\n\n'
  md += 'The Workers MDK can run today, for miners, containers, power meters, sensors and mining pools. A Worker is either ' +
    'published by the vendor whose device or pool it integrates, or maintained in this repository.\n\n'
  if (strictCount) {
    md += '> A row flagged "v1 strictness gaps" has a contract that does not yet meet the v1 requirements: it carries no ' +
      '`"contractVersion": "1"` stamp, and may also lack a canonical `unit` on numeric telemetry or `min` and `max` on ' +
      'numeric command parameters. Without the stamp these are reported as warnings, so they do not stop the Worker ' +
      'from loading; a contract that adds the stamp is held to them as errors. The rules are in ' +
      '[Contract validation](' + linkFromDocs('backend/core/mdk-worker/README.md') + '#contract-validation).\n\n'
  }

  md += sourceSection(
    entries, 'external', 'Vendor-built Workers', 'Vendor-built',
    'Built and maintained by the vendor, a device manufacturer or a mining pool, and fetched and schema-validated ' +
      'from their own repository at generation time. MDK does not independently test these against specific firmware ' +
      'or models beyond the contract shape. See the linked repository for what it actually supports.',
    'A row flagged "not confirmed this run" means the fetch itself failed (see ' +
      '[Contract conformance](#contract-conformance)); the row is kept rather than dropped.'
  )
  md += sourceSection(
    entries, 'in-repo', 'Tether-built Workers', 'Tether-built',
    'Built and maintained in this repository, with a bundled mock and unit and integration tests.'
  )

  md += '## Contract conformance\n\n'
  if (!gaps.length && !strictCount) {
    md += 'All worker contracts validate cleanly against the vendored schema.\n'
  } else if (!gaps.length) {
    md += `No worker contract fails ${schemaLink}. ${countContracts(strictCount)} ${STRICTNESS_SUMMARY}\n`
  } else {
    md += 'These contracts do not yet conform to '
    md += schemaLink + ', or could not be fetched/read at all. '
    md += 'Reported for confirmation on the PR; the catalog is still generated from everything else that succeeded.\n\n'
    for (const g of gaps) {
      md += `- \`${g.contract}\`${g.source === 'external' ? ' (vendor-built)' : ''}\n`
      for (const e of g.errors) md += `  - ${e}\n`
    }
    if (strictCount) {
      md += `\n${countContracts(strictCount, 'other ')} ${STRICTNESS_SUMMARY}\n`
    }
  }
  return md
}

function writeMarkdown (entries, gaps) {
  fs.writeFileSync(MD_OUT, renderMarkdown(entries, gaps))
}

async function main () {
  const validate = compileValidator(process.argv.includes('--strict'))
  const inRepo = buildEntries(validate)
  const external = await fetchExternalEntries(validate)

  // Each half is already sorted internally (by family, then brand) but this concatenation is
  // grouped by source, not a single global sort — and, worth noticing before assuming it's a
  // typo, `entries` and `gaps` concatenate in opposite source order from each other (external
  // first here, in-repo first below). `entries` leading with external matches the generated
  // page's vendor-first section order; nothing currently depends on `gaps`' order, so its
  // order is just whatever build order happened to produce, not a matching deliberate choice.
  // A consumer of catalog.json assuming `workers` is one globally-sorted list will be
  // surprised; sourceSection() re-filters by source for the Markdown output regardless.
  const entries = [...external.entries, ...inRepo.entries]
  const gaps = [...inRepo.gaps, ...external.gaps]
  const semanticGaps = [...inRepo.semanticGaps, ...external.semanticGaps]

  const listing = buildListing(entries)

  writeJson(entries, gaps, semanticGaps)
  writeMarkdown(entries, gaps)
  writeListing(listing.workers)

  if (gaps.length) {
    console.warn(`\n[generate-catalog] ${gaps.length} contract(s) did not conform or could not be read (warn-only; confirm/fix on PR):`)
    for (const g of gaps) {
      console.warn(`  - ${g.contract}${g.source === 'external' ? ' (vendor-built)' : ''}`)
      for (const e of g.errors) console.warn(`      ${e}`)
    }
  } else {
    console.log('[generate-catalog] all contracts conform to the schema.')
  }
  const strictCount = entries.filter(hasStrictnessGaps).length
  if (strictCount) console.log(`[generate-catalog] ${countContracts(strictCount)} v1 strictness gaps (warnings; flagged on the page).`)
  console.log(`[generate-catalog] wrote ${rel(JSON_OUT)} and ${rel(MD_OUT)} (${entries.length} workers, ${external.entries.length} vendor-built).`)
  if (semanticGaps.length) {
    console.warn(`\n[generate-catalog] ${semanticGaps.length} contract(s) conform to the schema but fail a semantic check (left out of ${rel(LISTED_OUT)}):`)
    for (const g of semanticGaps) {
      console.warn(`  - ${g.contract}${g.source === 'external' ? ' (vendor-built)' : ''}`)
      for (const e of g.errors) console.warn(`      ${e}`)
    }
  }
  if (listing.excluded.length) {
    console.warn(`[generate-catalog] ${listing.excluded.length} worker(s) left out of ${rel(LISTED_OUT)} (not confirmed this run, non-conformant, or failing a semantic check):`)
    for (const e of listing.excluded) console.warn(`  - ${e.package}`)
  }
  console.log(`[generate-catalog] wrote ${rel(LISTED_OUT)} (${listing.workers.length} listed workers).`)
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[generate-catalog] failed to run:', err)
    process.exitCode = 1
  })
}

module.exports = {
  rawFileUrl,
  blobUrl,
  toDocsLink,
  unconfirmedEntry,
  fetchExternalEntries,
  buildEntries,
  compileValidator,
  displayProvider,
  formatModels,
  renderMarkdown,
  familySection,
  otherFamiliesSection,
  isListed,
  listedEntry,
  buildListing,
  PUBLIC_REPO_URL,
  EXTERNAL_MANIFEST_PATH,
  FULL_SHA_RE
}
