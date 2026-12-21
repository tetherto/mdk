---
title: Contributing
description: Contribution workflow for all MDK repositories
docs@tether_slug: support/community/contributing
icon: GitPullRequest
---

# Contribute to MDK

Thank you for your interest in contributing to [MDK][mdk-repo]. MDK is released under the [**Apache License 2.0**][license].

By contributing, you agree that:

- You retain copyright over your contributions
- You grant a perpetual, worldwide, royalty-free license for their use
- Contributions are provided **"AS IS"**, without warranty

This document outlines the contribution workflow for the MDK repository, from setting up your development environment to
submitting pull requests, and participating in releases.

## Table of contents

- [Security](#security)
- [Release a Worker or app](#release-a-worker-or-app)
- [Monorepo structure](#monorepo-structure)
- [Get started](#get-started)
- [Development environment setup](#development-environment-setup)
- [Dependencies and supply chain](#dependencies-and-supply-chain)
- [Pull request workflow](#pull-request-workflow)
- [PR review](#pr-review)
- [Code standards](#code-standards)
- [Versioning and tagging](#versioning-and-tagging)

## Security

If you discover a security vulnerability, do not report it in a public issue.

Please follow the private disclosure instructions in [SECURITY.md][security].

## Release a Worker or app

Ship your Worker or app from your own package or repository so other operators can add it to their sites.
Publishing makes an integration available to install; catalog listings are maintained separately.

### Release your package

| Integration | Prepare and verify                                                                                       | Distribution                                                               |
| ----------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Worker      | Follow [Worker development][integration-build-worker] and [integration testing][integration-test-worker] | Share your package or repository and its device configuration requirements |
| App         | Follow [app packaging and publishing][integration-publish-app]                                           | Ship the manifests, controllers, and built UI described by the app guide   |

Include setup requirements, supported capabilities, configuration, permissions, and release information in your package's README.
The [CLI installation reference][integration-add-package] explains how operators add packages from npm or GitHub to their stack.

### Listing criteria

Maintainers review a listing request against checks you can run yourself, in your own CI.

| Integration | Criterion                                                  | What it covers                                                    |
| ----------- | ---------------------------------------------------------- | ----------------------------------------------------------------- |
| Worker      | `mdk validate worker --path <dir> --smoke` exits `0`       | [Contract and mock-device checks][integration-worker-checks]      |
| App         | `mdk validate app --path <dir> --smoke --strict` exits `0` | [Manifest, permission, and route checks][integration-add-package] |

The criteria cover conformance only. A listing is not a security review of the package: an operator reviews a third-party Worker or
app before installing it, and the [`mdk-worker-security` and `mdk-app-security` skills][integration-skill-suite] support that review.

### List a Worker

Request a listing in the [supported Workers catalog][integration-workers] by [opening an issue][integration-issues] with a link to your Worker contract,
or propose an entry in the [external Worker registry][integration-worker-registry] via your own PR. The [catalog maintenance process][integration-catalog-process] defines the source fields and verification used for that listing.

### List an app

Request a listing in the [supported apps reference][integration-apps] by [opening an issue][integration-issues],
or propose an entry in that reference via your own PR. Include the app's package or repository, purpose, installation instructions,
and requested permissions in either case. Maintainers review the proposed addition; publishing alone does not add a catalog entry.

## Monorepo structure

MDK is a monorepo with separate backend `backend/` and frontend `ui/` workspaces:

Choose the backend or frontend workflow that matches the area you are contributing to.

### Root configuration must be domain-aware

The repo top level is a fixed set of domains ([`ui/`][ui-readme], `backend/`, [`docs/`][docs-readme], `examples/`) plus tooling and repo-meta files.
Shared root config (today just `.gitignore`) is read across all of them, so every pattern must be written so it cannot
silently match another domain's source:

- **Anchor anything that targets one domain's build or runtime output.** Use `/name/` for the repo root or `domain/**/name/`
for a subtree. A bare `status` / `store` / `tmp` / `Checklist*` matches a file or directory of that name *anywhere*,
including UI source such as [`ui/packages/ui-foundation/src/store/`][ui-foundation-store].
- **Keep per-domain ignores in that domain's own `.gitignore`** ([`ui/.gitignore`][ui-gitignore], the per-package backend `.gitignore`s),
not the root. Things like `dist`, `.turbo`, and `build` belong to a domain.
- **Lint/format/type config is domain-owned, not shared at the root.** [`ui/`][ui-readme] ships its own [`.oxlintrc.json`][ui-oxlint] /
[`tsconfig.base.json`][ui-tsconfig] / `.prettierrc`; backend uses `@bitfinex/lint-js` (`bfx-lint-js`), whose ruleset ships
with the dependency and needs no config file. Do not add a root-level lint/tsconfig/prettier that would apply across domains.
- **A genuinely shared convention is fine if it applies identically to every domain** - e.g. committing
`config/*.json.example` while ignoring the generated `config/*.json`. Note it as shared so the intent is clear.

## Get started

### Prerequisites

Before contributing, ensure you have the following installed:

- **[Node.js][node]** [>=24][node-version]
- **Git** (latest stable version)
- **npm 11 [(< 12)][npm-version]**

## Development environment setup

<details>
<summary>1. Fork and clone</summary>

1. Fork [the repository][mdk-repo-git] on GitHub.
2. Clone your fork locally and navigate into the project directory:
```bash
git clone https://github.com/username/mdk.git
cd mdk
```

1. Add the upstream remote:

```bash
git remote add upstream https://github.com/tetherto/mdk.git
```

</details>

<details>
<summary>2. Stay in sync</summary>

Keep your fork in sync with the main repository. For example:

```bash
git fetch upstream
git merge --ff-only upstream/main   # fails loudly if main has diverged
```

</details>

### Install and build

From the repository root, install dependencies and build:

```bash
npm run setup       # install root and UI workspaces
npm run build       # build all domains
```

The root workspace contains backend packages, tools, and the MVP site example (`examples/mvp-site`), MDK's example mining site; the UI has its own
workspace. The root commands include both.

### Check your changes

Before submitting changes, run the checks relevant to your work from the repository root:

```bash
npm run test        # run tests
npm run lint        # run linters
npm run typecheck   # check types
npm run check:deps  # check backend dependency pins, after a dependency change
```

> [!IMPORTANT]
> Integration tests can fail with `CHANNEL_CLOSED` on macOS when endpoint-security or
> traffic-inspecting network tools are running. Run them on Linux or in CI.

Select checks according to the affected packages and behavior. Documentation-only changes need the
[documentation checks][docs-checks] rather than the full application test suite.

### Work on one domain

For a backend-only checkout, install the root workspace and scope checks to its members:

```bash
npm install
npm run lint --workspaces --if-present
npm test --workspaces --if-present
```

For frontend-only work, use the shared setup and build instructions, then start the development server from the UI workspace:

```bash
cd ui
npm run dev
```

The [UI contribution guide][ui-contributing] covers package-specific workflows.

## Dependencies and supply chain

Every third-party dependency is code that runs on an operator's site. A pull request that adds, removes, or updates one follows
the rules in this section. Maintainers review dependency changes against them, and CI checks some of them.

MDK's own workspace packages are outside these rules: the [release process][releasing] sets their versions.

### Pin what you add

| Dependency                 | Rule                                                                 |
| -------------------------- | -------------------------------------------------------------------- |
| Registry package: runtime `dependencies` of a `backend/` package | Give an exact version, such as `1.4.2`. `npm run check:deps` rejects a range here, and CI runs it on every pull request |
| Registry package: anywhere else                                  | Give a bounded version or range, such as `1.4.2` or `^1.4.2`. Never use `latest`, `*`, or an open-ended range such as `>=1.0.0` |
| Git or URL                 | Pin a full commit SHA. A branch or tag is not a pin |
| Third-party GitHub Action  | Pin a full commit SHA and name the version in a trailing comment |

These cases are exempt:

- **`overrides` entries.** An override sets the version of a transitive dependency, so a floor such as `>=8.12.2` is deliberate
  there: it keeps the fix while letting later releases through. Add one only when no direct dependency change can do the job,
  and record why in [Root overrides](#root-overrides).
- **Workflows and actions from this repository's own GitHub organization.** A shared workflow, such as the Vale prose lint, can
  track a branch. The SHA rule covers code the organization does not control.

Inside this repository and in CI, a version range in `package.json` is not the pin. The lockfile is: it records the exact
version and integrity hash of every package, transitive ones included.

The lockfile does not reach operators. npm leaves it out of a published package, so installing a published MDK package resolves
dependencies from that package's `package.json`. That is why the runtime `dependencies` of a `backend/` package must be exact.

### Root overrides

`package.json` cannot carry comments, so the reason for each entry in the root `overrides` block is kept here. A pull request
that adds, changes or removes an override updates this table in the same change.

| Override           | Why                                | Drop when                               |
| ------------------ | ---------------------------------- | --------------------------------------- |
| `crypto-js`        | Stands in a local package, `examples/mvp-site/lib/mdk-crypto-lib`, for the registry one | |
| `serialport`       | Stands in an empty package (`npm:noop`) for the registry one | |
| `katex`            | Sets the version of a transitive dependency. `micromark-extension-math` asks for `^0.16.0`, and every 0.16 release is affected by GHSA-238p-pmpm-9mq7 | `micromark-extension-math` accepts a fixed `katex` |
| `run-con` > `ini`  | Holds `ini` at `^6.0.0`. Its code matches 7.0.0, but its `engines` accept any Node 24, so a root install on Node below 24.15 does not warn | The root `engines.node` floor reaches `>=24.15` |

### Commit the lockfile with the change

Regenerate the lockfile in the same pull request, from the directory that owns it: the repository root for backend packages and
tools, [`ui/`][ui-readme] for the UI workspace. A standalone example, such as `examples/mvp-site/ui/` or
`examples/mdk-ui-shell-template/`, owns its own lockfile: regenerate it from that example's directory. To find the owner, walk up
from the changed `package.json` to the nearest `package-lock.json`.

```bash
npm install --package-lock-only --ignore-scripts --no-audit --no-fund
```

Keep the lockfile diff limited to the packages the pull request changes. Unrelated version changes hide the lines a reviewer
needs to read, so revert them before you push.

### Make the case for a new dependency

A pull request that adds a dependency states the following in its description:

- What the package does, and why existing code, an existing dependency, or the platform cannot do it
- Its license
- Who publishes it and how actively it is maintained
- Whether it relies on an install script. Most CI jobs skip install scripts with `--ignore-scripts`, but the CLI package test and
  end-to-end jobs run a plain `npm ci`, and `npm run setup` runs a plain `npm install` on a contributor's machine. An install
  script therefore runs in CI and on developer machines.

MDK is licensed under Apache-2.0, so a new dependency needs a license compatible with it. A permissive license, such as MIT, BSD,
ISC, or Apache-2.0, is acceptable. A copyleft license, such as GPL, LGPL, or AGPL, or a package with no stated license, needs
maintainer sign-off before the pull request merges. CI does not fail on a license, so the reviewer makes this call from the
description.

### Wait before adopting a fresh release

Prefer a version that has been published for at least 3 days. Compromised releases are typically detected and removed within
hours or days, so the wait keeps them out of the lockfile. The period matches common tooling defaults, such as
the [npm release-age preset in Renovate][renovate-release-age].

<details>
<summary>Check a version's age</summary>

List the publish date of every version:

```bash
npm view <package> time
```

</details>

This is a recommendation, not a blocking rule, and nothing automated checks it. When a newer release is the better choice, such
as one that fixes a security issue, say why in the pull request.

The wait protects this repository's lockfiles only. As with [pinning](#pin-what-you-add), it does not reach an operator who
installs a published MDK package.

### What CI checks

| Check                | Fails when                                                                 |
| -------------------- | -------------------------------------------------------------------------- |
| Lockfile consistency | A lockfile is out of sync with its `package.json`, or no lockfile covers a package |
| Security audit       | An installed package has a known vulnerability of high or critical severity that is not allowlisted |
| Dependency pins      | A `backend/` package's third-party runtime dependency is not an exact version or differs from another package's, or a backend package requires a module it does not declare or declares one it never requires. Run `npm run check:deps` locally; CI runs it as part of the release consistency check |

The [CI workflow][ci-workflow] defines these checks. The release consistency check runs on every pull request. The
security audit runs only on a pull request, and only for some changed paths:

| A pull request that changes                                    | Security audit     |
| -------------------------------------------------------------- | ------------------ |
| `ui/`                                                          | The UI workspace   |
| `backend/core/` or `backend/workers/`                          | The root workspace |
| A workflow, action, or script under `.github/`                 | Both               |
| Only root files, such as the root `package.json` or lockfile   | Both               |
| Only `backend/tests/`, `examples/`, or `packages/`, or a mix of these with root files | None |
| Only documentation                                             | None               |

When your change gets no audit, run `npm audit` yourself in the directory that owns the lockfile.

The other rules in this section, such as pinning outside `backend/`, the release wait and the case for a new dependency, have no
automated check, so reviewers apply them by reading the `package.json` and lockfile diffs.

## Pull request workflow

### Conventional types

MDK uses Conventional Commits-style types for both branch names and PR titles.

| Type       | Use for                                     |
| ---------- | ------------------------------------------- |
| `feat`     | New features                                |
| `fix`      | Bug fixes                                   |
| `docs`     | Documentation changes                       |
| `refactor` | Code refactoring without behavior change    |
| `test`     | Test additions or changes                   |
| `chore`    | Tooling, dependencies, repo maintenance     |
| `perf`     | Performance improvements                    |
| `style`    | Formatting only (no logic change)           |
| `ci`       | CI configuration changes                    |
| `build`    | Build system or external dependency changes |

### Branch naming convention

Create branches using the following pattern:

```bash
{type}/{short-description}
```

Where `{type}` is one of the [conventional types](#conventional-types).

#### Branch naming examples

```bash
# New feature
git checkout -b feat/mdk-new-device

# Bug fix
git checkout -b fix/timeout-handling
```

### Commit message template

The repository ships a commit message template at [`.gitmessage`][gitmessage] that pre-fills the
commit editor with the expected format (type, summary, body, and Task Id/Related PR references).
Enable it once per clone:

```bash
git config commit.template .gitmessage
```

This is a local convenience only — it is not enforced, and the [conventional types](#conventional-types)
above remain the source of truth for commit, branch, and PR naming.

### Pull request steps

1. Sync your local main with upstream `main`.
2. Create a branch from local `main`.
3. Make your code changes.
4. Write or update tests.
5. Run the applicable [checks for your changes](#check-your-changes), using [scoped commands](#work-on-one-domain) when appropriate.
6. Commit changes with meaningful messages.
7. Push your branch and open a Pull Request targeting the upstream `main`.

### PR checklist

Before submitting your PR, ensure that:

- [ ] Affected code builds using the [build instructions](#install-and-build)
- [ ] Applicable tests, linting, and type checks pass using the [check instructions](#check-your-changes)
- [ ] New features include tests
- [ ] Dependency changes follow the [dependency rules](#dependencies-and-supply-chain), with the regenerated lockfile in the same PR
- [ ] Behavior, config, API, or CLI changes either include their documentation in the same PR or check the `docs-required`  
box in the PR template to request input from the docs maintainer
> Where documentation is included, you may request a review round from a maintainer with `docs-review`.
- [ ] Generated pages affected by the change are regenerated, using the command named in that file's `DO NOT EDIT` header (a Worker contract, a plugin manifest, or devkit component source each rewrite a different file)

> [!NOTE]
> The [`docs-freshness`][docs-freshness] workflow enforces this on every PR as a required check: a stale
> generated page, a skipped generator, or a broken generator all fail the run. CI only detects the drift, it never regenerates
> for you. Run `npm run regenerate-docs` and commit the result in the same PR.

### PR title format

Use the following convention:

```bash
{type}({scope}): {description}
```

Where `{type}` is one of the [conventional types](#conventional-types) and `{scope}` is the publishable package the change is
in, for example `kernel` or `client`, so every changelog entry names its package. A change outside a publishable package uses the
affected area, for example `api` or `ci`.

Examples:

- `feat(kernel): add a device registry filter`
- `fix(client): resolve action timeout handling`
- `docs(api): update stats documentation`

### Breaking and deprecating changes

A change that adds to, breaks, or deprecates a [public interface][releases-public] marks itself so the changelog and the reviewers
can find it:

| Change                        | Commit                                     | Pull request                   |
| ----------------------------- | ------------------------------------------ | ------------------------------ |
| Adds to or changes a public interface without breaking it | No `!` | Tick "changes a public interface" in the PR template |
| Breaks a public interface     | `!` after the type, such as `feat(client)!:`, and a `BREAKING CHANGE:` footer | Tick "changes a public interface" in the PR template |
| Deprecates a public interface | A `DEPRECATED: MDK-DEP-NNNN` footer | Tick "deprecates a public interface", and follow the [deprecation checklist][releasing-deprecate] |

Ticking either box requires an entry in the matching section of [`CHANGELOG.md`][changelog]'s `## Unreleased`, in the layout
the [`changelog` skill][changelog-skill] defines. The [release roles](RELEASING.md#roles) set who approves it.

## PR review

All pull requests go through the following review steps:

1. **Automated checks**: Linting and tests must pass.
2. **Code review**: At least 2 maintainer approvals are required.
3. **Feedback resolution**: All requested changes must be addressed.
4. **Squash and merge**: Maintainers squash commits to keep history clean.

### Workflow diagram

```mermaid
flowchart TB
    subgraph contributor [Contributor]
        start((Start)) --> createBranch[Create branch from main]
        createBranch --> test[Run tests]
        test --> testGw{Tests pass?}
        testGw -->|No| fix[Fix issues]
        fix --> test
        testGw -->|Yes| createPR[Create PR]
        createPR --> review
        address[Address feedback] --> pushFixes[Push fixes]
        pushFixes --> test
    end

    subgraph reviewer [Reviewer / Maintainer]
        review[Code review]
        reviewGw{Approved?}
        review --> reviewGw
        reviewGw -->|Request changes| address
        reviewGw -->|Rejected| cancel[Close PR]
        reviewGw -->|Approved| merge[Merge to main]
        merge --> tagGw{Tag release?}
        tagGw -->|No| endNoTag((End))
        tagGw -->|Yes| tag[Tag version]
        tag --> deploy[Deploy]
        deploy --> deployGw{Deploy success?}
        deployGw -->|Yes| endSuccess((End))
        deployGw -->|No| rollback[Rollback]
        rollback --> fix
    end
```

## Code standards

Backend JavaScript follows the `@bitfinex/lint-js` ruleset (`bfx-lint-js`, run by `npm run lint`) to keep the codebase consistent
and easy to review across repositories.

Key rules:

- 2-space indentation
- No semicolons
- Single quotes for strings
- Space after keywords (`if`, `for`, `while`)
- No unused variables

## Versioning and tagging

The [release and deprecation policy][releases] defines what each part of a version promises,
which interfaces the promise covers, and how a deprecation is announced and removed. A change that breaks or deprecates a public
interface follows it, and marks its commits and pull request as [Breaking and deprecating changes](#breaking-and-deprecating-changes)
describes.

When the MDK team provides a release, they are cut from a `release/<version>` branch, verified in CI,
promoted to the public repo, then tagged. For the full release process and checklist, see [RELEASING.md][releasing].

Happy contributing, and thanks for helping improve MDK! 🚀

## Links

[mdk-repo]: https://github.com/tetherto/mdk/
<!-- docs@tether.io: external link — preserve URL -->

[security]: SECURITY.md
<!-- docs@tether.io: security → https://github.com/tetherto/mdk/blob/v1.0.0/SECURITY.md -->

[license]: LICENSE
<!-- docs@tether.io: license → https://github.com/tetherto/mdk/blob/v1.0.0/LICENSE -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: docs/reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->

[npm-version]: docs/reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->

[mdk-repo-git]: https://github.com/tetherto/mdk.git
<!-- docs@tether.io: external link — preserve URL -->

[releasing]: RELEASING.md
<!-- docs@tether.io: releasing → https://github.com/tetherto/mdk/blob/v1.0.0/RELEASING.md -->

[releasing-deprecate]: RELEASING.md#deprecating-an-interface
<!-- docs@tether.io: releasing-deprecate → https://github.com/tetherto/mdk/blob/v1.0.0/RELEASING.md#deprecating-an-interface -->

[releases]: docs/reference/releases.md
<!-- docs@tether.io: releases → reference/releases -->

[changelog]: CHANGELOG.md
<!-- docs@tether.io: changelog → https://github.com/tetherto/mdk/blob/v1.0.0/CHANGELOG.md -->

[changelog-skill]: skills/changelog/SKILL.md
<!-- docs@tether.io: changelog-skill → https://github.com/tetherto/mdk/blob/v1.0.0/skills/changelog/SKILL.md -->

[releases-public]: docs/reference/releases.md#public-interfaces
<!-- docs@tether.io: releases-public → reference/releases#public-interfaces -->

[gitmessage]: .gitmessage
<!-- docs@tether.io: gitmessage → https://github.com/tetherto/mdk/blob/v1.0.0/.gitmessage -->

[integration-build-worker]: docs/guides/workers/build-a-worker.md
<!-- docs@tether.io: integration-build-worker → guides/workers/build-a-worker -->

[integration-test-worker]: docs/guides/workers/test-a-worker.md
<!-- docs@tether.io: integration-test-worker → guides/workers/test-a-worker -->

[integration-publish-app]: docs/guides/apps/build-an-app.md#publish-the-package
<!-- docs@tether.io: integration-publish-app → guides/apps/build-an-app#publish-the-package -->

[integration-add-package]: packages/cli/README.md#adding-and-validating-apps-and-workers
<!-- docs@tether.io: integration-add-package → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/README.md#adding-and-validating-apps-and-workers -->

[integration-worker-checks]: docs/guides/workers/test-a-worker.md#check-the-package
<!-- docs@tether.io: integration-worker-checks → guides/workers/test-a-worker#check-the-package -->

[integration-skill-suite]: packages/mdk-skill/README.md
<!-- docs@tether.io: integration-skill-suite → https://github.com/tetherto/mdk/blob/v1.0.0/packages/mdk-skill/README.md -->

[integration-workers]: backend/workers/docs/supported-workers.md
<!-- docs@tether.io: integration-workers → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/supported-workers.md -->

[integration-issues]: https://github.com/tetherto/mdk/issues
<!-- docs@tether.io: integration-issues → https://github.com/tetherto/mdk/issues -->

[integration-worker-registry]: backend/workers/external-workers.json
<!-- docs@tether.io: integration-worker-registry → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/external-workers.json -->

[integration-catalog-process]: docs/reference/maintainers/single-source-of-truth.md#supported-workers-catalog
<!-- docs@tether.io: integration-catalog-process → https://github.com/tetherto/mdk/blob/v1.0.0/docs/reference/maintainers/single-source-of-truth.md#supported-workers-catalog -->

[integration-apps]: docs/reference/apps/supported-apps.md
<!-- docs@tether.io: integration-apps → reference/apps/supported-apps -->

[docs-checks]: docs/reference/maintainers/linters.md
<!-- docs@tether.io: docs-checks → https://github.com/tetherto/mdk/blob/v1.0.0/docs/reference/maintainers/linters.md -->

[ui-contributing]: ui/docs/CONTRIBUTING.md
<!-- docs@tether.io: ui-contributing → https://github.com/tetherto/mdk/blob/v1.0.0/ui/docs/CONTRIBUTING.md -->

[docs-readme]: docs/README.md
<!-- docs@tether.io: docs-readme → https://github.com/tetherto/mdk/blob/v1.0.0/docs/README.md -->

[ui-readme]: ui/README.md
<!-- docs@tether.io: ui-readme → https://github.com/tetherto/mdk/blob/v1.0.0/ui/README.md -->

[ui-foundation-store]: ui/packages/ui-foundation/src/store/index.ts
<!-- docs@tether.io: ui-foundation-store → https://github.com/tetherto/mdk/blob/v1.0.0/ui/packages/ui-foundation/src/store/index.ts -->

[ui-gitignore]: ui/.gitignore
<!-- docs@tether.io: ui-gitignore → https://github.com/tetherto/mdk/blob/v1.0.0/ui/.gitignore -->

[ui-oxlint]: ui/.oxlintrc.json
<!-- docs@tether.io: ui-oxlint → https://github.com/tetherto/mdk/blob/v1.0.0/ui/.oxlintrc.json -->

[ui-tsconfig]: ui/tsconfig.base.json
<!-- docs@tether.io: ui-tsconfig → https://github.com/tetherto/mdk/blob/v1.0.0/ui/tsconfig.base.json -->

[ci-workflow]: .github/workflows/ci.yml
<!-- docs@tether.io: ci-workflow → https://github.com/tetherto/mdk/blob/v1.0.0/.github/workflows/ci.yml -->

[renovate-release-age]: https://docs.renovatebot.com/presets-security/#securityminimumreleaseagenpm
<!-- docs@tether.io: external link — preserve URL -->

[docs-freshness]: .github/workflows/docs-freshness.yml
<!-- docs@tether.io: docs-freshness → https://github.com/tetherto/mdk/blob/v1.0.0/.github/workflows/docs-freshness.yml -->
<!-- mdk-monorepo: the release promotion copies this workflow to the public mirror; see RELEASING.md -->
