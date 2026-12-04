---
name: mdk-validation-suite
description: >
  Run the MDK monorepo's local validation checks and write one Markdown
  verification report: npm dependency vulnerabilities and dependency review,
  unit and integration tests, security tests and site security blueprint
  conformance, and the capacity benchmark for N devices. Use when asked to
  "run the checks locally", "verify the release", "validate this checkout",
  "benchmark for N devices and write it up", "generate a verification report",
  or to check the stack still matches the security blueprint before a release.
metadata:
  suite: mdk-developer-skill
  mdk_version: "{{MDK_VERSION}}"
license: Apache-2.0
---

# Validate an MDK checkout and report on it

Runs every check a release needs on the local checkout and turns the results into one report: what ran, how, and what it
found. Scripts collect and render the mechanical results; you add the parts that need judgement (the security blueprint
review, interpretation, follow-ups).

**Never commit, push or stage anything.** The report is an untracked file. If a check needs a code change to pass, report
it as a finding; do not fix it unless the user asks.

## When to use

| Situation | Action |
| --- | --- |
| "Run the checks / verify this checkout and write a report" | This skill, all phases |
| "Benchmark N devices" as part of a verification | This skill, `bench` phase |
| Size a site from the benchmark results | Hand off to `mdk-site-sizing` |
| Audit packages before `npm publish` | `mdk-publish-security` (deeper per-package review) |
| Security-review a vendor Worker or App | `mdk-worker-security` / `mdk-app-security` |

## Workflow

Copy this checklist:

```text
Validation progress:
- [ ] 1. Preflight: repo root, quiet machine, user's device count and topology
- [ ] 2. run-checks.mjs: deps, review, tests, security (benchmark last, on an idle machine)
- [ ] 3. Triage every non-zero exit before writing it up
- [ ] 4. Blueprint review -> blueprint.json
- [ ] 5. Notes -> notes.json (interpretation, follow-ups)
- [ ] 6. render-report.mjs -> VERIFICATION-REPORT-<date>.md
- [ ] 7. Hand back: path, verdicts, anything not run and why
```

Paths below are relative to this skill's directory (`<skill>`). Run the scripts from the repo root, or pass `--repo`.

### 1. Preflight

- Confirm the working directory is the MDK monorepo root (`package.json` with workspaces and `backend/tests/benchmark`)
- Record whether an MDK stack is running (`run-checks.mjs` notes PM2 processes). Stop it only if the user agrees: it skews
  the benchmark
- Ask for nothing you can default. Defaults: 1280 devices on 1, 2 and 4 Workers, baseline = last `v*` tag before HEAD

### 2. Run the checks

```bash
OUT=$(mktemp -d)/mdk-validation
node <skill>/scripts/run-checks.mjs --phases deps,review,tests,security --out "$OUT"
node <skill>/scripts/run-checks.mjs --phases bench --devices 1280 --workers 1,2,4 --out "$OUT" --resume
```

- The tests phase takes 10 to 20 minutes and runs workspaces one at a time; the benchmark takes 4 to 9 minutes per run. Run
  long phases in the background and wait for them; do not poll
- Run the benchmark after the tests, with nothing else busy on the machine
- Each command's output is in `$OUT/logs/<phase>/`. `$OUT/results.json` holds everything the report needs
- The deps phase needs registry access (`npm audit`). `--with-npx` adds CI's `audit-ci` gate, which downloads `audit-ci`
- `--resume` refuses saved results from another commit. Check out that commit or use a new `--out`; pass
  `--allow-mixed-commits` only when the user accepts a mixed report, which then lists each phase's commit

What each phase runs, its pass rule and its known false alarms: [`references/checks.md`](./references/checks.md).

### 3. Triage

Never report a failure you have not read the log for. Common causes, all in `references/checks.md`:

- UI tests failing against a stale `ui/packages/*/dist` (the script rebuilds first; with `--no-ui-build` it re-runs after a
  rebuild and marks the first run superseded)
- `npm audit signatures` aborting on a registry E404 for an attestation (registry problem, not a finding)
- The harness exiting 1: it does that whenever the verdict is red; read which criterion
- A workspace exiting non-zero with zero failed tests: lint or a crash before the runner printed totals

Re-run a single workspace with `--phases tests --only <location> --resume`. It replaces only that workspace's result, and
the security section's workspace results follow the latest tests run.

### 4. Security blueprint review (manual)

Read `docs/guides/security/index.md` and trace each code-verifiable claim to its implementation and test. Write
`$OUT/blueprint.json`. Procedure, starting checklist and JSON shape: [`references/blueprint-review.md`](./references/blueprint-review.md).

### 5. Notes

Write `$OUT/notes.json` with what the numbers mean. All keys are optional:

```json
{
  "summary": ["- One extra at-a-glance bullet"],
  "sections": { "3": ["Markdown lines appended to section 3"], "6": ["## 6. Extra section", "..."] },
  "followUps": ["Judgement-call follow-ups; data-driven ones are generated"],
  "artifacts": ["Extra files worth listing"]
}
```

Explain benchmark results against site needs, not just the verdict: compare against the previous local run in
`backend/tests/benchmark/results/` when one exists, and call out regressions that one re-run would confirm or rule out.

### 6. Render

```bash
node <skill>/scripts/render-report.mjs --results "$OUT/results.json" --out VERIFICATION-REPORT-$(date +%F).md
```

It picks up `blueprint.json` and `notes.json` beside `results.json`, refuses to overwrite an existing file (`--force` to
replace) and never writes through a symlink. Read the rendered report once end to end before handing it back.

### 7. Hand back

Give the report path, one line per section verdict, every phase that did not run and why, and the side effects on disk
(`results.json` lists tracked files that changed during the run; there should be none).

## Rules

- Quote numbers from `results.json` and the logs. Do not estimate a test count or a latency
- A red or failed check stays red in the report. Explain it; do not soften it
- Report a tool you could not run (not installed, download declined) under the section it belongs to, as not run
- Benchmark results come from a developer machine unless the user says otherwise: say so, and keep the harness's own
  caveats (short soak, indicative RSS slope)
