# Checks run by `run-checks.mjs`

One section per phase: the commands, what passes, and the false alarms seen on real runs. The `env` block (git, host,
toolchain, running PM2 processes) is always collected.

## deps: npm dependency vulnerabilities

For every tracked `package-lock.json` (currently root, `ui/`, `examples/mvp-site/ui/`, `examples/mdk-ui-shell-template/`):

```bash
npm audit --json                  # all deps; --package-lock-only when node_modules is not installed
npm audit --omit=dev --json       # production tree, installed lockfiles only
npm audit signatures              # registry signatures and attestations, installed lockfiles only
npx --yes audit-ci@7.1.0 --config .github/scripts/audit-ci.jsonc   # with --with-npx, root and ui/ only
```

- A lockfile's production tree is reported clean only when its production audit ran clean, or, without `node_modules`, when
  the all-deps audit ran clean. An errored audit, or all-deps findings with no separate production audit, say so
- **Fail**: any high or critical finding, or any moderate in a production tree
- **Pass with observations**: dev-only low or moderate findings, or an audit that errored
- `npm audit signatures` can abort with `E404 ... /-/npm/v1/attestations/<pkg>@<version> - Not found`. The registry advertises
  an attestation it does not serve. CI treats a non-zero exit there as WARN; report it, do not call it a vulnerability
- CI's own gate is `audit-ci` at high/critical with an allowlist (`.github/scripts/audit-ci.jsonc`). Quote its allowlist
  entries and their expiry if you run it

## review: dependency review

CI runs `actions/dependency-review-action` on pull requests. It needs GitHub, so the phase reproduces its checks locally:

- `npm run check:deps` and `npm run check:lockfiles` (exact pins, one spec per dependency, every package covered by a lockfile)
- Lockfile diff of the root and `ui/` lockfiles against `--baseline` (default: last `v*` tag before HEAD): added, removed,
  changed, and **downgraded** packages. A runtime package moving down a version can roll back a published fix
- Licenses of production deps against the publish-security allowlist (`Apache-2.0`, `MIT`, `ISC`, `BSD-2-Clause`,
  `BSD-3-Clause`, `0BSD`, `BlueOak-1.0.0`, `CC0-1.0`, `Python-2.0`, `Unlicense`). SPDX expressions are evaluated: every
  `AND` branch must be allowed, one `OR` branch is enough, so `MIT AND GPL-3.0-only` is flagged
- Scoped licence exceptions (`LICENSE_SCOPED_EXCEPTIONS` in `scripts/lib.mjs`): `OFL-1.1` is accepted for `@fontsource/*` and
  `@fontsource-variable/*` only, and listed as accepted rather than flagged. OFL-1.1 on any other package is still flagged
- Lockfile entries resolved outside `registry.npmjs.org`, with whether a git source is pinned to a 40-char commit SHA
- Production packages that declare an install script
- `uses:` in `.github/workflows` and `.github/actions` not pinned to a commit SHA
- Which of `gitleaks`, `semgrep`, `trivy`, `osv-scanner` are not installed

Known observations that need a hand check, not a fix:

- `UNKNOWN` licence on a package that uses the legacy `licenses` array (for example `base-64@0.1.0`, MIT). The empty `{}`
  placeholder npm writes for a `file:` override link target is not a package and is not counted
- `OFL-1.1` on a webfont outside `@fontsource/*` / `@fontsource-variable/*`: normal for fonts; confirm the package is a font,
  then add its scope to `LICENSE_SCOPED_EXCEPTIONS`
- Vendor Workers in `examples/mvp-site` come from git; each must be pinned to a full commit SHA

## tests: unit and integration tests

```bash
npm run test -w <location>        # every root workspace with a test script, one at a time
npm run test:scripts              # root tooling tests
npm --prefix ui run build         # skipped with --no-ui-build
npm --prefix ui run test -- --continue
```

- One at a time on purpose: backend integration tests open DHT nodes and ports, and parallel runs contend
- Backend `test` scripts run `lint` first, so a lint error exits non-zero with no failed test
- Counts come from each runner's summary: brittle `# tests = P/T pass`, node:test `ℹ tests` / `ℹ pass` / `ℹ fail`, vitest
  `Tests  N passed (T)`. Brittle suites are split into unit and integration by the npm script that ran them
- **Stale UI build**: `ui/` tests import the packages' built `dist/`, and turbo's `test` task does not depend on `build`. A
  `dist/` older than its source fails tests that pass in CI (seen: 5 failures in `@tetherto/mdk-react-adapter` auth hooks).
  The phase rebuilds first. With `--no-ui-build` it re-runs after a rebuild and marks the first run superseded; report both
- Run a single workspace again with `--phases tests --only <location> --resume`. Only that workspace's saved result is
  replaced, and saved security results pick up the new exit code

## security: security tests

- Every file in [`security-suites.json`](./security-suites.json) exists, and its workspace passed in the tests phase. Add a
  file there when a blueprint control gets a new test
- Tracked files that look like keys or env files (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `.env*`), less the allowlist
  in the same JSON
- `gitleaks detect --redact --exit-code 3` when gitleaks is installed. Exit 3 is a finding (section fails); any other non-zero
  exit is the tool failing, reported as an error with no verdict (section passes with observations)
- The blueprint conformance review is manual: [`blueprint-review.md`](./blueprint-review.md)

## bench: performance and benchmark

```bash
cd backend/tests/benchmark
node processes/run-process.js --devices <n> --workers <w> --id cap-<n>devices-<w>workers-<yyyymmdd>
```

- One run per `--workers` value. An existing id gets `-r2`, `-r3`, ... (the repeat-run convention the sizing skill merges)
- The harness exits 1 whenever the overall verdict is red. That is a result, not a harness error; a missing results JSON is
- `config/benchmark.config.json` is gitignored. When it is missing the phase copies the `.example`; fill its `hardware`
  block so the report names the host
- Criteria: telemetry cycle headroom, routine action e2e p99, fleet-wide action (every device executed), Kernel action
  capacity from a ramp, steady CPU, rejects plus timeouts, RSS slope. The thresholds come from each result's `thresholds`
- Results from before the site write path landed have only a flood accept p99 (`latencies.actionSubmit`). The report labels
  that row; do not compare it with the e2e p99
- Run on an idle machine after the tests. A laptop with a nearly full disk or an active editor adds noise; one outlier run
  is a reason to re-run that topology, not to call a regression
- The soak is 60 s, so RSS slope is indicative only. A leak claim needs the 24 h soak in the capacity template
- Pitfall when reading Kernel command status by hand: `updatedAt` is restamped by the verification write about 5 s after
  SUCCESS, so it is not the completion time. The harness polls promptly for this reason
