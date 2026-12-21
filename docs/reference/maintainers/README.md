# Docs maintainer plumbing

Maintainer reference for this monorepo's docs. Read it when you are **changing the docs themselves**: documenting a new Worker, adding a page
that needs port signals, or changing the IA. To **use** MDK, start at [`../../README.md`](../../README.md).

| File | What it owns |
|------|--------------|
| [`ia.md`](ia.md) | Information architecture: one fact / one folder, where docs live, integration ontology, the QA gates, and the [Derived vocabulary](ia.md#derived-vocabulary) target. |
| [`agent-ready-sdk.md`](agent-ready-sdk.md) | Contract for [`backend/core/`](../../../backend/core/README.md) and [`backend/workers/`](../../../backend/workers/README.md) artifacts: what `mdk-contract.json` already ships, and the `USAGE.md` + `examples/` conventions added on top. |
| [`single-source-of-truth.md`](single-source-of-truth.md) | Port-signal comments for links and callouts on pages that port to [https://docs.mdk.tether.io/](https://docs.mdk.tether.io/), the UI manifest workflow, and the [generated pages](single-source-of-truth.md#generation-scripts) with the generator that owns each. |
| [`tag-vocab.yaml`](tag-vocab.yaml) | Presentation overlay: slug → display labels for tags that originate in `mdk-contract.json` and UI JSDoc, plus the docs-only `integration-kinds` browse roll-up. Not a constraint surface. |
| [`linters.md`](linters.md) | The docs checks: what each runs, where, and whether it blocks. Distinct from the IA-specific gates in [`ia.md`](ia.md#qa-gates). |

Together these files describe how an artifact in `*/packages/**/` reaches the docs catalog. Engineers own the contract
([`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json), UI registry generator); the docs side adds prose,
runnable examples, a thin presentation overlay, and port signals that let the public docs site rewrite cross-references on port.

The end-user-facing content ([`concepts/`](../../concepts/), [`tutorials/`](../../tutorials/), [`guides/`](../../guides/)) and the goal-based router ([`README.md`](../../README.md)) live in [`docs/`](../../README.md).

## Docs-code parity

> This is the product-change flow; a reader-reported gap in existing docs uses a
> [`docs-needed` issue](../../../.github/ISSUE_TEMPLATE/docs-needed.yml).

Docs ship in the same release as their code, and from v1 a [hard gate](#hard-gate-v1) is proposed on the release PR. A label tells
maintainers that docs action is needed. It is added by hand or by checking the box in the [PR template](../../../.github/pull_request_template.md),
so an open source contributor flags docs the same way an internal engineer does. Each checkbox adds its own label through the
[labeler workflow](../../../.github/workflows/docs-required.yml):

- `docs-required`: the code change ships without its docs
- `docs-review-required`: the docs are included in the PR; the engineer requests review from the docs maintainer

A reviewer who finds a label missing adds it, or amends the PR description if they have write access.

This flow does not gate a contributor's merge. Either label stays until the maintainer removes it: `docs-required` once the docs
have landed, `docs-review-required` once the docs in the PR have been reviewed. When the docs land in the same PR during review,
switch `docs-required` to `docs-review-required` at merge. A stale label holds the release.

Docs catch up one sprint behind the code, on purpose. Code lands on `develop` during a sprint; the release branch is then
documented through the next sprint and published once its docs are in place. That lag is why no docs check runs on a
contributor's PR: the hold is on the release.

The [release checklist](../../../RELEASING.md) runs
[`scripts/release/docs-queue.mjs`](../../../scripts/release/docs-queue.mjs) (`npm run release:docs-queue -- <version>`). It
counts the merged PRs in this release that still carry either label, and holds the release on any item already in the
previous release.

A new item ships without its docs only when someone defers it: add `docs-deferred` next to its docs label, so the PR records
who chose to ship it and when. The script holds the release on a new item without it, and the changelog lists each deferred
change under `## Documentation debt`, so public readers know. Deferring is the item's one deferral: at the next release
it is carried over and holds. A MAJOR and its release candidates take no deferral: every item in their queue is cleared before
the release, and the script holds a MAJOR on a deferred item too. A PR is in the release when it is on the release branch,
whether it merged to `develop` before the cut or as a fix to the release branch. A community PR from the public repo enters
the queue through its sync PR here: label that PR.

To work through the debt, `npm run release:docs-queue -- --all` lists the whole docs worklist: every merged PR that still
carries either label, on any branch, oldest release first, with the release each one shipped in.

### Hard gate (v1)

From v1, it is proposed that CI runs the same script on a PR to `main` from a `release/*` branch, so the hold no longer
depends on the release checklist. The gate can only fail the release PR, which the release engineer owns; a contributor's PR
has no docs check to fail.

Wiring: DevOps marks the workflow a required check on `main` through branch protection, a repo setting. The workflow follows the conventions of the scheduled docs checks, pinned action
commits and a concurrency group as in `table-refs.yml` in `.github/workflows/`.

