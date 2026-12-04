# Releasing MDK

This document is for maintainers cutting a release. For contribution guidelines, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Release checklist

Copy this into the PR or release ticket for each release.

### Prepare (private repo)

- [ ] Create release branch: `release/<version>`
- [ ] Run `npm run release:bump -- <version>`. It makes every edit in the list below, then runs the `release:check` checks
      (versions, pins, app manifests, private packages already on npm, lockfiles, dependency hygiene) and exits `1` if any fails, including when a
      [link into the repository's tree](docs/reference/maintainers/linters.md#public-urls-into-this-repo) is still unpinned.
      It never commits, tags or publishes. `--dry-run` lists the edits and writes nothing. Reviewing the lockfile diff, the
      generated pages and the changelog stays manual.

  If `release:bump` can't run, do its work by hand:

  - Update `"version"` in every tracked `package.json` (root, `backend/`, `packages/`, `ui/`, `examples/`; not the vendored
    `examples/mvp-site/lib/mdk-crypto-lib`) and every `mdk-app.yaml` (test fixtures and the scaffold template stay at
    `0.1.0`), following the [`bump-mdk`](./skills/bump-mdk/SKILL.md) skill
  - Update every pinned `^semver` `@tetherto/mdk-*` reference to `^<version>` in all four dependency fields (`devDependencies`
    included): the UI packages' sibling pins, the backend packages' pins on each other, and the CLI and its templates. The npm
    publish step accepts only exactly `^<version>`
  - Update the [`README.md`](./README.md) release links: the version badge's tag URL and any `[v<version>]` link text
  - Pin every link into the repository's tree to `v<version>`
  - Refresh lockfiles: `npm install` at the repo root, in [`ui/`](./ui/README.md), and in each `examples/**` directory with its
    own `package-lock.json`; [`bump-mdk`](./skills/bump-mdk/SKILL.md) has the exact commands and drift check
  - Regenerate the UI registry and the HTTP API references: `npm run generate:ui-registry`, then `npm run generate:api-reference`
- [ ] Run the [`bump-mdk`](./skills/bump-mdk/SKILL.md) pin check and private-flag check against the new version; both print nothing
- [ ] Dry-run the npm publish plan: copy `.github/scripts/npm-publish.mjs` from the public repo and run
      `node npm-publish.mjs plan --ref release/<version>` from the release branch's repo root. It reads only the registry. Expect no
      `plan failed`, and every package meant to ship listed in a wave; a missing one is marked `private`
- [ ] Confirm no unexpected changes in [`package-lock.json`](./package-lock.json) files
- [ ] Regenerate the generated pages: `npm run regenerate-docs`, then commit anything it changes
- [ ] Confirm nothing is left stale: `npm run regenerate-docs -- --check` passes. The
      [`docs-freshness`](.github/workflows/docs-freshness.yml) workflow enforces the same check as a required status on every PR;
      running it locally first surfaces drift before it turns the release PR red
- [ ] Check the docs queue: `git fetch --tags upstream`, then from the release branch, in a clone with the `upstream` remote,
      run `npm run release:docs-queue -- <version>` (needs `gh` signed in; behind the Socket Firewall, prefix
      `SFW_UNKNOWN_HOST_ACTION=warn`). Exit 1 holds the release (see
      [Docs-code parity](docs/reference/maintainers/README.md#docs-code-parity)). Clear each item it lists, or add
      `docs-deferred` to a new one to ship it without its docs, then run it again until it passes. Do this before the
      changelog: deferred changes are marked there
- [ ] Add entry for `v<version>` in [`CHANGELOG.md`](./CHANGELOG.md) with the [`changelog`](./skills/changelog/SKILL.md) skill
- [ ] Run tests — pass
- [ ] Run build — pass
- [ ] Private CI passes on the release branch

### Promote (public repo)

- [ ] Before pushing anything to the public repo, keep the coding-agent eval out of the promotion tree: don't include
      `test/coding-agent-eval/` or `skills/coding-agent-eval/`. They hold the tasks and answer keys the eval grades against, and a
      coding agent that can read the keys in the public repo can't be scored fairly. In the promotion tree,
      `! git ls-files | grep coding-agent-eval` passes; on failure it lists the files to remove. A pushed commit stays readable
      on the fork even after a later commit deletes the files. If the keys were ever pushed, they are exposed:
      replace the task set
- [ ] Promote the verified commit to the public repo (`mdk`) on a `release/v<version>` branch from a fork, and open the release PR
      to `main` titled `release: v<version>`. Leave the public `.github/` alone, except for the docs files below, which the
      promotion copies so both repos run the same docs checks and forms. Each one replaces the public version where one exists
      (`link-check.yml` does): keep this repo's copy, not the public one. Carry deletions (a directory removed here must be
      removed there too). Change nothing in the shipped directories (`backend/`, `packages/`, `ui/`, `examples/`) on the public side:
      a fix needed there goes into the private release branch first and is promoted again. An edit made only in the public repo is
      lost at the next promotion. The docs files the promotion copies:
      - `.github/workflows/docs-freshness.yml`
      - `.github/workflows/docs-required.yml`
      - `.github/workflows/link-check.yml`
      - `.github/workflows/vale-docs.yml`
      - `.github/ISSUE_TEMPLATE/docs-needed.yml`
      - `.github/pull_request_template.md`
      - `.vale.ini`
- [ ] Confirm the shipped directories arrived intact: with both repos fetched into one clone, run
      `git diff --stat <private-tag> <public-commit> -- backend packages ui examples`. Expect only the promotion's own edits (the
      repository name, links to files that stay private); any manifest, lockfile or source change is drift to fix in the private repo
- [ ] Public CI passes on the release PR, including **📦 Pack Check**: it builds, packs and checks every package the release will
      publish (versions, internal `^<version>` pins, entry files in each tarball). A red Pack Check means the release would ship broken

### Merge and publish (public repo)

Merging the release PR publishes the release to npm: the public repo's `.github/workflows/publish.yml` runs on the commit the merge
lands on `main`, and only when that commit's message contains `release: v` or `release/v`.

- [ ] Merge with **Squash and merge** or **Create a merge commit**, never rebase-merge. The `v` matters in both names: a merge
      commit reads `Merge pull request #<pr> from <fork>/release/v<version>`, so a branch named `release/<version>` (like the
      private one) depends on the PR title alone. With squash, check the title GitHub proposes still reads
      `release: v<version> (#<pr>)`: for a single-commit PR it is taken from the commit, not the PR title
- [ ] Don't create the `v<version>` tag yourself. The workflow tags the merged commit after approval, and stops if a `v<version>` tag
      already points at a different commit
- [ ] In Actions → **Publish to npm**, a member of `mdk-publish` who didn't merge the PR approves the `release` deployment (GitHub
      hides the approve button from whoever merged)
- [ ] Check the run summary: the plan lists every package at `<version>`, published wave by wave in dependency order
- [ ] Confirm the published versions: `npm view @tetherto/mdk-<package> version` for each package. The registry can take a couple
      of minutes to show them

What gets published: every package that is not `private`, has `publishConfig.access: public`, and has `repository` pointing at
`tetherto/mdk` (with its `directory`). All of them must be at `<version>`, and their internal dependencies pinned to `^<version>`. A
package that isn't ready yet is skipped with a warning. The [package reference](docs/reference/setup/packages.md) marks every package
that isn't private as `publishable`, so check these fields too. A new package also needs an npm trusted publisher (repository
`tetherto/mdk`, workflow `publish.yml`, environment `release`) before its first release, or the preflight stops the whole release.

If the publish doesn't complete:

- **The run was skipped**: the commit on `main` doesn't contain `release: v` or `release/v`. Open a release PR again (a
  `release/v<version>` branch with an empty commit titled `release: v<version>` is enough) to start it
- **Plan, build or preflight failed**: nothing was tagged or published. Fix the cause on `main`, then open a release PR again as
  above to rerun it
- **Publishing failed and needs a fix in the repo**: **Re-run failed jobs** reruns the same commit, so it fails the same way. If no
  package was published yet, delete the tag the run created (`v<version>`), fix the cause on `main`, then open a release PR again as
  above. The new run tags the new commit
- **Publishing stopped partway for an outside reason** (for example an npm outage): use **Re-run failed jobs** on the run. The tag is
  reused and packages already on npm are skipped. Tarballs are kept for 7 days
- **A published version is broken**: npm versions can't be replaced. Deprecate it
  (`npm deprecate @tetherto/<package>@<version> "<reason>"`) and release a patch
