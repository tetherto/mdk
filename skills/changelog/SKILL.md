---
name: changelog
description: Generate the changelog for the next MDK release by carefully diffing the previous release tag against the current tree and rotating the existing CHANGELOG.md into the year archive. Use when cutting a release, preparing release docs, or when asked to "update the changelog" / "write the changelog for vX.Y.Z".
argument-hint: "[target-version e.g. 0.5.0] — optional; inferred/asked if omitted"
allowed-tools: [Bash, Read, Write, Edit, Grep, Glob]
---

# MDK release changelog

Produce the changelog for the **next** release by investigating what actually
changed between the previous release tag and the current working tree — one
categorized entry per real change, anchored to concrete paths — then rotate the
old changelog into the archive (re-nested, prose untouched).

Target version: **$ARGUMENTS** (e.g. `0.5.0`). If empty, infer and confirm (see
Step 1). **Never** guess the version silently.

## Golden rules

- **Describe the release outcome, not the PR/commit narrative.** The changelog
  documents the *net difference* between the two release endpoints — what a consumer
  gets in the new version — not the sequence of PRs/commits that produced it. The
  linear `BASE..TARGET` tree diff is the source of truth for *what* changed; commits
  only explain *why* and reveal what to collapse. Two consequences you must enforce:
  - **Landed then reverted within the cycle → omit entirely.** Net effect is zero, so
    for this release it never happened. It will not appear in the tree diff; do not
    resurrect it from the commit log.
  - **Landed then refactored / renamed / superseded within the cycle → one entry for
    the final state only.** Never "added X (#1), then reworked X's API (#2)" — describe
    the X that actually ships, as a single entry.
- **"New" is a claim to check, not an assumption.** Before writing that something was *added*,
  *gained*, *now does* X, or gets a *new* Y, confirm it did not already exist at `BASE`:
  `git show BASE:<path>` for a file, or `git grep <symbol> BASE -- <path>` for a symbol. If it
  existed and merely changed, it belongs in `## Changed` describing *what* changed — never in
  `## Added`. Two failure modes this catches, both of which read as confident and are simply false:
  - **A pre-existing mechanism credited as new.** A method, poll, flag or dependency that was
    already there, whose *behavior* changed. Describe the behavior change, not the mechanism.
  - **The wrong cause credited for a real improvement.** Something that already existed gains one
    property (a backoff, a guard, an extra field) and the entry credits the whole mechanism. Name
    the property that actually changed.
  Run this check per item as you write, not as a review pass — it is one command and it is the
  single most common source of confidently wrong changelog entries.
- **A figure is a claim to verify, not a default to strip.** A count, size, or duration pulled from the diff (a case
  count, a file count, a percentage) is real information when it is accurate at `BASE..TARGET` — cutting it to sound
  safer throws that information away. Verify it against the thing it names (`wc -l`, the file it counts, the report
  that produced it), the same as any other claim, and keep it if it checks out. Only drop a figure that turns out
  wrong, or that names a one-off run with no fixture or report behind it (a self-reported "N trials" no test suite
  recorded) — the number isn't what disqualifies it, the absence of a reproducible source is.
  Prefer the delta over a bare snapshot when both endpoints are checkable (`262 → 273`, not just `273`): a lone count
  says nothing about direction or scale, but a before/after tells the reader what actually happened this release,
  and stays true as a historical fact regardless of what the count is next time.
- **Diff, don't paraphrase commit subjects.** Commit messages lie, squash, and
  omit. Read the real `git diff` for each area and describe what the code/docs
  actually do now. Commit history is only a map of *where* to look and *what to drop*.
- **The archived content is never rewritten, only re-nested.** When you rotate the
  current [`CHANGELOG.md`](../../CHANGELOG.md) into the archive, the *prose is untouched* — same wording,
  bullets, tables, links, and `#PR` refs. The only permitted changes are the
  mechanical re-nesting described in Step 3 (drop the title, add an `### Overview`
  header, demote every heading one level). Never re-summarize or "improve" archived
  content.
- **Match the house depth.** Existing entries use file paths, module/responsibility
  tables, and dependency lists. Aim for that specificity, not one-liners.
- **The changelog is prose — apply the docs style guide.**
  [`CHANGELOG.md`](../../CHANGELOG.md) is not exempt from
  [`docs/reference/maintainers/style.md`](../../docs/reference/maintainers/style.md). In particular wrap prose lines to
  **150–180 chars** (tables and fenced code are exempt), and follow its link and
  wording conventions. Read `style.md` before writing this file.
- **The changelog is a published artifact — no internal references.** Never cite
  PR/issue numbers, branch names, internal ticket ids, or contributor handles: to an
  outside reader they are dead links that mislink to unrelated items and expose internal
  development activity. Describe every change by its **outcome and code paths** only.
  Public identifiers (GHSA advisory ids, published package names/versions, the release
  tag) are fine. (Old archived entries may still contain such refs — leave them verbatim
  per the archive rule, but never add new ones.)
- **Keep confidential material out.** No real customer/site/device names or telemetry,
  no third-party/vendor names, no unreleased or internal-only features or flag names,
  and no internal identifiers. Run whatever pre-publish leak check your project provides
  before handing off.
- **Draft only — do not commit, tag, or push.** Leave the files staged-but-uncommitted
  for the user to review.

## Layout this skill owns

| File | Role |
|---|---|
| [`CHANGELOG.md`](../../CHANGELOG.md) (repo root) | `## Unreleased`, which collects entries for the next release as PRs land, then the detailed changelog for the **current** release. The [entry template](#step-4--write-the-new-changelogmd) is the one definition of the layout. |
| `docs/reference/changelog-archive/<year>-archive.md` | Past releases, appended in **ascending** order (newest at the bottom). Each entry is nested one level below the live changelog — top header `## vX.Y.Z`, sections `### …`, subsections `#### …` (see Step 3). |

## Step 1 — Establish the range and versions

```bash
git fetch --tags --quiet 2>/dev/null || true
PREV_TAG=$(git describe --tags --abbrev=0)      # previous release tag
echo "Previous tag: $PREV_TAG"
```

- **BASE** = the tag/ref you diff *from* (usually `$PREV_TAG`). **TARGET** = the ref you
  diff *to* — HEAD, or an explicit ref (e.g. a remote release branch) if the release is
  being cut there rather than on your checkout.
- **Range to investigate:** `BASE..TARGET`. If the user named two tags, use them.
- **`CUR_VERSION`** = version parsed from the existing [`CHANGELOG.md`](../../CHANGELOG.md) first line
  (`# Changelog: mdk-X.Y.Z`) **on TARGET** — `git show TARGET:CHANGELOG.md | head -1`,
  not necessarily your working copy. This is the release about to be archived.
- **`NEW_VERSION`** = `$ARGUMENTS` if given; else propose a bump from `$PREV_TAG`
  (patch/minor/major) and **ask the user to confirm** before writing anything.

**Guard against a divergent BASE — this is mandatory, not optional.** A tree diff
across two branches that have diverged is garbage: the commits unique to BASE show up
as *deletions*, so the changelog would list the previous release's own work as
"Removed." Verify BASE is a true ancestor of TARGET first:

```bash
git merge-base --is-ancestor "$BASE" "$TARGET" && echo "OK: linear" || echo "DIVERGENT — STOP"
git rev-list --count "$TARGET".."$BASE"    # commits in BASE missing from TARGET — must be 0
```

If it reports DIVERGENT (or the count is non-zero), **stop and report** — do not
generate from that range. Offer the fixes: pick a BASE that *is* an ancestor
(`git describe --tags TARGET`), or rebase/merge TARGET onto BASE first so the range
becomes linear.

Then sanity-check and report the plan before proceeding:
- If `NEW_VERSION == CUR_VERSION`, do **not** archive — the current CHANGELOG already
  targets this version; you are only refreshing it.
- If a `## vCUR_VERSION` header already exists in the archive, skip archiving (idempotent)
  and say so.

## Step 2 — Investigate the history carefully

Build a map of the surface area first, then read the real diffs.

```bash
git log --oneline --no-merges "$BASE".."$TARGET"        # what happened
git diff --stat "$BASE".."$TARGET"                       # where, how big
git diff "$BASE".."$TARGET" -- backend/ | head -400      # read per domain
git diff "$BASE".."$TARGET" -- ui/       | head -400
git diff "$BASE".."$TARGET" -- examples/ docs/
```

**The net tree diff is the truth; the log is the map.** `git diff BASE..TARGET`
already reflects the *outcome* — work that was added and later reverted in the cycle
simply isn't in it, and work that was reworked shows only its final form. So describe
what the diff shows, and use the log only to (a) understand intent and (b) spot churn
to collapse. When a commit subject describes something you can't find in the net diff
(e.g. "add Foo" but there's no Foo), it was reverted or superseded later — **leave it
out**. When several commits touch the same surface ("add Foo", "rename Foo", "fix Foo
types"), write **one** entry for the Foo that ships.

**Start from `## Unreleased`.** Read it on TARGET (`git show TARGET:CHANGELOG.md`): those are the entries PRs added for
this release, including every change marked as breaking or deprecating
([`CONTRIBUTING.md`](../../CONTRIBUTING.md#breaking-and-deprecating-changes)). Each one is a claim to check against the tree
diff like any other: drop an entry whose change was reverted, rewrite one whose change was reworked, and add the changes the
diff shows that no PR entered. Cross-check with `git log --format='%B' "$BASE".."$TARGET" | grep -E 'BREAKING CHANGE:|DEPRECATED:'`
so no marked change is missing.

Then dig into each meaningful area with focused `git diff`/`git show` and, where the
diff is ambiguous, open the current file with Read to confirm present-day behavior.
Pay special attention to:

- **Breaking changes** — removed/renamed exports, moved files, changed `package.json`
  `exports`/`files`/`engines`, protocol version bumps, required consumer migration steps.
- **New public API** — new packages, hooks, components, CLI commands, protocol actions,
  workers, plugins. Note the import path and the gating (permissions, flags).
- **Dependency changes** — added/removed/bumped deps and *why* (feature vs. security).
- **Security** — pinned/overridden deps clearing advisories (cite the GHSA id).

Categorize every real change into the sections of the [entry template](#step-4--write-the-new-changelogmd). Drop noise (formatting-only, internal churn with no consumer impact)
unless it changes a documented contract.

## Step 3 — Rotate the current changelog into the archive

Only if Step 1 said to archive. The archive nests each release one heading level
**below** the live changelog, so it reads as one long document. This is a mechanical
re-nesting — the prose never changes. Reproduce the shape of the most recent existing
archive entry exactly (read it first: `grep -nE '^#{1,2} v[0-9]' <archive>` then look at
the newest block).

The live [`CHANGELOG.md`](../../CHANGELOG.md) looks like:

```markdown
# Changelog: mdk-X.Y.Z
## Unreleased
## vX.Y.Z
- summary bullets…
## Breaking changes
### <subsection>
…
> For previous releases, see the [changelog archive](...)
```

The archived entry must become:

```markdown
## vX.Y.Z
### Overview
- summary bullets…
### Breaking changes
#### <subsection>
…
```

The exact transform (apply in order):

1. **Drop** the `# Changelog: mdk-X.Y.Z` title line.
2. **Keep** `## vX.Y.Z` as the entry's top header (h2 — do *not* demote this one).
3. **Insert** an `### Overview` header before the summary bullets.
4. **Demote every other heading one level:** `## Section` → `### Section`,
   `### Sub` → `#### Sub`, `#### …` → `##### …`. (Guard against `#` lines inside fenced
   code blocks — track fence state and never demote those. Verify first with
   `grep -c '```' CHANGELOG.md`.)
5. **Drop** the trailing `> For previous releases…` archive blockquote, and the `## Unreleased` section with everything under
   it: Step 4 promotes those entries into the new release.
6. Leave all prose, bullets, tables, links, and `#PR` refs byte-identical otherwise.

**Verify heading levels before appending:**

```bash
grep -n '^#\{1,6\} ' <transformed-entry>   # every heading in the new entry, with its level
```

Diff those levels against the **immediately preceding** archive entry's
(`grep -nE '^#{1,6} ' <archive> | tail -40`): the two must line up section-for-section
— same depth for the version header, same depth for top-level sections, same depth for
subsections.

Then append the transformed entry at the **bottom** of the year archive
(`docs/reference/changelog-archive/<year>-archive.md`; create it if missing), separated
by one blank line. **Do not touch any other archived entry** — the verify step confirms
the diff is append-only. A small transform script (drop/reorder/demote over the lines,
respecting fences) is more reliable than hand-editing a long changelog.

## Step 4 — Write the new [`CHANGELOG.md`](../../CHANGELOG.md)

Overwrite [`CHANGELOG.md`](../../CHANGELOG.md) for `NEW_VERSION` in this template, the one definition of the changelog layout.
Sections appear in this order, and an empty section is omitted, except `## Unreleased`, which starts every new file empty.

```markdown
# Changelog: mdk-<NEW_VERSION>

## Unreleased

<!-- Entries for the next release, added by PRs, under the section headings below demoted to ###. -->

## v<NEW_VERSION>

<!-- One line per highlight, the part a reader scans for in bold. -->
- <Highlight>

## Breaking changes

<!-- MAJOR and the [exceptions in the release policy](./docs/reference/releases.md#exceptions) only. -->

### <Interface> <what changed>

<Why, and who is affected.>

| Removed | Replacement | Deprecation ID |
| --- | --- | --- |
| `<old>` | `<new>` | `MDK-DEP-NNNN` |

<Migration steps. Say whether `mdk upgrade` handles it. In a MAJOR, link the section of the migration guide instead, which owns the steps.>

## Breaking changes (experimental)

<!-- Changes to Experimental interfaces, any MINOR. -->

## Added

## Changed

## Deprecated

| ID | Interface | Replacement |
| --- | --- | --- |
| `MDK-DEP-NNNN` | `<interface>` | `<replacement>` |

The [deprecations register](./docs/reference/releases.md#deprecations-register) gives each one's earliest removal.

## Removed

<!-- Each removed interface, with its ID. A Stable one also goes under Breaking changes. -->

## Security

| Advisory | Severity | Package | Affected | Fixed in | Resolution |
| --- | --- | --- | --- | --- | --- |
| `GHSA-xxxx-xxxx-xxxx` | High | `<package>` | `<range>` | `<versions>` | <one sentence> |

## Dependencies

| Change | Reason |
| --- | --- |

## Fixed

## Upgrade steps for generated projects

<!-- Only if projects created by `mdk create` must change. -->

## Documentation debt

<!-- Each change that ships without its docs, from the docs queue. -->

> For previous releases, see the [changelog archive](./docs/reference/changelog-archive/<year>-archive.md)
```

- Promote every checked `## Unreleased` entry into its section of `## v<NEW_VERSION>`, one heading level up, then add the
  changes the tree diff found that no PR entered
- Use concrete paths, tables, and dependency lists as the existing entries do
- Keep the trailing archive blockquote
- List the changes that ship without their docs under `## Documentation debt`. Run
  `npm run release:docs-queue -- <NEW_VERSION> --ref <TARGET>`, and give each item labeled `docs-deferred` one bullet that names the
  change; never cite the PR, per the rules above.

## Step 5 — Verify and hand off

- Confirm the archive still parses (version headers in ascending order, newest at the
  bottom, old entries unchanged): `git diff --numstat docs/reference/changelog-archive/`
  should show **`N  0`** (additions only, zero deletions), and the single hunk header
  should sit at the end of the file — never edits inside prior versions.
- Confirm cross-links resolve (archive link year is correct).
- Confirm the newly appended entry's top header is `## vX.Y.Z` (never `#`) and that its
  heading levels match the preceding entry's depth (see the heading-level check in
  Step 3) — this is a separate check from the numstat check above, since a wrong
  heading level is still a pure-addition diff and won't show up there.
- Run a quick content check for confidential material before handing off (real
  customer/site/device names, vendor names, internal-only features or flag names),
  using whatever pre-publish leak check your project provides.
- Summarize to the user: version range diffed, what was archived, section counts in the
  new changelog, and the files written. **Do not commit** — leave everything for review.
