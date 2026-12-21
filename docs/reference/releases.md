---
title: Release and deprecation policy
description: How MDK versions and schedules releases, which versions receive fixes and for how long, and how an interface is deprecated and removed
docs@tether_slug: reference/releases
---

## Overview

This page is the contract between MDK and the people who build on it and operate it. It defines what a version number promises,
which interfaces the promise covers, when releases ship, which versions receive fixes and for how long, and how an interface is
deprecated and removed. The step-by-step procedure for cutting a release is in the [release process][releasing], and who makes and
approves each decision is in its [Roles table][releasing-roles].

The policy covers every publishable `@tetherto/mdk-*` package that the [package reference][packages] lists: the Kernel, Gateway,
Worker runtime and contract, client, app runtime, MCP server, agent, the `mdk` CLI and its templates, and the UI toolkit. They ship
at one version number, so they follow one policy.

These follow their own versioning, and the policy covers only how [their compatibility is managed](#vendor-workers-and-apps):

- Apps and Workers in their own repositories, such as catalog apps and the vendor-built Workers in
  [`external-workers.json`][external-workers]
- Everything under `examples/`
- Mock servers and test utilities

## Versioning

### Version numbers

MDK follows [Semantic Versioning 2.0.0][semver] for every [Stable](#stability-levels) interface.

| Part    | Increments when a release                  | What you do                                |
| ------- | ------------------------------------------ | ------------------------------------------ |
| `MAJOR` | Changes a Stable interface incompatibly, including removing a deprecated interface | Read the migration guide, apply it, and test |
| `MINOR` | Adds an interface or capability, or deprecates one, without breaking existing use | Upgrade freely. Check the release notes for a data migration, and plan a move off anything deprecated. |
| `PATCH` | Fixes a bug or a security issue without changing a public interface | Upgrade freely |

The MAJOR tracks compatibility, not the size of what is new: a new Worker family ships in a MINOR, at the
[stability level](#stability-levels) it has earned.

| Change                                     | Release                                              |
| ------------------------------------------ | ---------------------------------------------------- |
| New capability, package, route, CLI command, or optional field | MINOR |
| New feature that replaces an existing interface | MINOR, with the old interface deprecated |
| Removing the replaced interface            | Next MAJOR window |
| A feature that needs a break and can't wait for the window | Experimental in a MINOR, or wait. A feature never forces an early MAJOR. |

### Public interfaces

The compatibility promise covers these interfaces at the level shown. An Experimental interface becomes Stable under the
[stability rules](#stability-levels) without waiting for a MAJOR.

| Interface                        | What's covered                             | Level             |
| -------------------------------- | ------------------------------------------ | ----------------- |
| Worker contract | [`mdk-contract.schema.json`][contract-schema] for a given schema generation, and the exports of `@tetherto/mdk-worker` | Stable |
| Gateway HTTP API | Documented routes, methods, request and response fields, and status codes ([Gateway guide][gateway]) | Stable |
| MDK Protocol | The [message envelope][protocol], the action catalog, and each action's payload | Stable |
| App interfaces | The exports of `@tetherto/mdk-client` and `@tetherto/mdk-app-runtime`, the [app manifest][app-manifest] (`mdk-app.yaml`), and the route table (`mdk-plugin.json`) | Stable |
| `mdk` CLI | Command names, flags, exit codes, and documented `--json` output ([CLI reference][cli]) | Stable |
| Stack manifest (`mdk.yaml`) | [Fields][mdk-yaml] under a given `apiVersion` | Stable |
| Environment variables and config | Documented names, keys, and defaults | Stable |
| Error codes | Documented codes, not the message text | Stable |
| Runtime baseline | The supported Node.js and npm range in the [environment requirements][environment] | Stable |
| Peer dependencies | The MAJOR of every `peerDependencies` entry, such as React or `zod`, in Experimental packages too | Stable |
| Generated projects | A project created by `mdk create` never has to be regenerated, and its `@tetherto/mdk-*` dependencies keep resolving. The Worker template uses Stable interfaces only and keeps building unchanged. The dashboard template and the app template's starter UI use the Experimental UI toolkit and can need the listed upgrade steps. | Stable |
| Other package entry points | Exports of the Kernel, Gateway, core, protocol, identity, RBAC, and stats packages | Experimental |
| UI toolkit | Exported components, hooks, and stores, with the props and types in `dist/registry.json` | Experimental |
| MCP server | Tool names, input schemas, and safety annotations ([MCP server][mcp]) | Experimental |
| Agent | `@tetherto/mdk-agent` and `@tetherto/mdk-ui-agent` | Experimental |

These carry no compatibility promise, in any release:

- Deep imports that a package's `exports` map doesn't expose
- Log lines, error message text, and undocumented metric names
- Anything outside the policy's scope, which the [Overview](#overview) lists
- The on-disk layout of stores, which can change in any release except a PATCH. Stored data is never lost: the release that
  changes a layout ships an automatic [migration](#migrations-and-generated-projects).

### What counts as a breaking change

A change is breaking if code, configuration, or data that worked against the previous release stops working, or silently behaves
differently, without the user changing anything:

- Removing or renaming an export, route, CLI command or flag, manifest field, environment variable, or package
- Adding a required argument, field, or config key
- Changing a documented default, return shape, status code, exit code, or `--json` field
- Raising the minimum Node.js or npm version, except under the [runtime baseline](#runtime-baseline) rule
- Moving a peer dependency to a new MAJOR, such as `zod` 3 to 4
- Removing a package from npm or from a template, or renaming a shipped skill without an alias
- Changing stored data without an automatic migration

Adding an optional field or export, fixing behavior to match the documentation, changing log or error text, and performance changes
that keep behavior are not breaking. A fix that changes behavior people demonstrably rely on is treated as breaking even if the old
behavior was a bug.

### Schema versions

Every YAML or JSON configuration file that MDK reads carries an `apiVersion` field, which names the schema generation the file was
written against, in the form `mdk/v<N>`, as the first key of the file. [`mdk.yaml`][mdk-yaml] carries it today. Each other file takes it
from the `1.x` MINOR that adds it to that file; until then `mdk validate` rejects it there as an unknown key, for example in
`mdk-app.yaml`, so don't add it.

| Rule                    | Commitment                                                              |
| ----------------------- | ----------------------------------------------------------------------- |
| Which files             | Every file MDK parses and a user or generator writes: `mdk.yaml`, `mdk-app.yaml`, `mdk-plugin.json`, `mdk-contract.json`, the catalog and Worker manifests (`external-workers.json`), and any new one |
| Which files are not | `package.json`, `tsconfig.json`, and other files owned by another tool |
| When the number changes | Only when the file's schema changes incompatibly. Adding an optional field never changes it. |
| New generation          | Ships only in a MAJOR. The previous generation stays accepted alongside it for the full [deprecation window](#deprecation-window), so a Worker built against `mdk/v1` keeps loading on the MAJOR that introduces `mdk/v2`. |
| Missing field           | In `mdk.yaml`, an error. In every other file, read as `mdk/v1`. From the `1.x` MINOR that adds the field to a file, `mdk validate` warns when it is missing there through the rest of `1.x`, and it is an error from `2.0.0`, which its migration guide covers. |
| Unknown generation      | Rejected with an error that names the version and the MDK release that supports it, never silently misread, from the `1.x` MINOR that adds `apiVersion` to that file. `mdk.yaml` accepts any value today. |
| Generators | `mdk create`, `mdk add`, and every template write `apiVersion` into each file from the `1.x` MINOR that adds it there. A new config file type can't ship without one. |
| Each file has its own number | `mdk.yaml` can move to `mdk/v2` while `mdk-contract.json` stays on `mdk/v1`. The [support table](#support-table) lists the current generation of each. |

The MDK Protocol envelope carries `version` in every message instead, because messages aren't files. It follows the same rules: a
new envelope `version` ships only in a MAJOR, when the envelope or an action payload changes incompatibly.

The Worker contract identifies its generation with `contractVersion` in `mdk-contract.json`. It adopts `apiVersion` in a `1.x`
MINOR, and `contractVersion: "1"` then stays accepted as an alias for `apiVersion: "mdk/v1"` until a MAJOR removes it
(`MDK-DEP-0004`). A file that carries both must give the same generation in each.

### Stability levels

MAJOR, MINOR, and PATCH say when an interface may break. A stability level says which interfaces the promise covers, so a new
feature isn't locked to its first shape the day it ships in a MINOR. Experimental is the one opt-out level; everything else public
is Stable.

| Level        | Guarantee                                  | Can break in            | Marked by                       |
| ------------ | ------------------------------------------ | ----------------------- | ------------------------------- |
| Stable       | The full policy: Semantic Versioning, the deprecation window, and a migration guide | MAJOR only | Default |
| Experimental | Opt-in preview. Can change or be removed in any MINOR, without a deprecation window, and is listed under `Breaking changes (experimental)`. | Any MINOR | The [public interfaces](#public-interfaces) table for a whole package. Otherwise an `@experimental` TSDoc tag, an "Experimental" docs badge, an `/experimental` subpath export, or a `--experimental` CLI flag. |
| Deprecated   | Works as documented and receives fixes until removed | After the [window](#deprecation-window) | The [deprecation markers](#how-a-deprecation-is-announced) |
| Internal     | No promise | Any release | Not in an `exports` map, or an `@internal` TSDoc tag |

- An Experimental package is never unpublished or dropped from a template in a MINOR, its peer dependencies never move to a new
  MAJOR in a MINOR, and a change to an export that a template uses comes with `Upgrade steps for generated projects`. These hold
  for Experimental packages too, because breaking them breaks generated projects.
- An Experimental interface becomes Stable once it is documented, tested, used by at least one first-party app or Worker, unchanged
  for two MINOR releases, and signed off. An Experimental interface inside a Stable package that isn't Stable
  within six months is reviewed for removal, and Experimental packages are reviewed at each MAJOR announcement.
- Security fixes apply at every level. An Experimental feature inside a Stable package is off by default.

## Release cadence

### One release line

MDK is released from `main` as a single line. Each release publishes every publishable package at the new version, even one that
didn't change, so one version number always identifies a set built and tested together. Each release gets one `v<version>` tag and
one GitHub Release.

| Release type | Cadence                                    | Contents                         | Breaking changes       |
| ------------ | ------------------------------------------ | -------------------------------- | ---------------------- |
| MINOR        | Every two weeks, on a fixed train | Features, additions, deprecations, and fixes | No, Experimental interfaces aside |
| PATCH        | Between trains, when a fix can't wait | Bug and security fixes only | No |
| MAJOR        | At most once every 12 months, in a scheduled window | Removals of deprecated interfaces and new schema generations | Yes, with a migration guide |

The MINOR train is date-driven. A feature that misses a train waits for the next one. A train with nothing to ship is skipped, and
the skip is noted on the [support table](#support-table).

### Major releases

A MAJOR is scheduled, not triggered. It isn't cut because one breaking change is ready: breaking changes are batched into the next
window, and a window with nothing to remove is skipped.

At least three months before a MAJOR ships, MDK publishes one announcement stating:

- The target month of `x.0.0`
- The deprecations it removes: only those whose [window](#deprecation-window) ends before `x.0.0` ships. Nothing joins the
  list after the announcement.
- The [end-of-life date](#major-lifecycle) of the current MAJOR

The announcement goes on the [support table](#support-table), in the release notes of every release from then on, and in a GitHub
Discussion. If the date moves, it moves later, never earlier, and is announced the
same way.

### Release candidates

The release candidate (`-rc.N`) is the only pre-release form. There is no alpha or beta channel: an unready feature ships as
Experimental inside a normal release. Release candidates are published under the npm `next` dist-tag, so npm never installs one by
default.

| Rule    | Commitment                                 |
| ------- | ------------------------------------------ |
| MAJOR   | Always has release candidates. `x.0.0-rc.1` is published at least two weeks before `x.0.0`, with the migration guide in draft. |
| MINOR   | Release candidates are optional, for a risky change |
| PATCH   | Never has release candidates |
| Between release candidates | Fixes and documentation only. No new feature and no new breaking change after `rc.1`. |
| `x.0.0` | The last release candidate republished without code changes. A fix after the final release candidate means another one. |
| Promise | None between release candidates or with the final release. A release candidate receives no fixes outside the next one, so don't run one in production. |

### Patch releases

A PATCH is cut from the latest release of a supported MAJOR. It:

- Contains only bug and security fixes that already landed on `main`. A fix that can't land on `main` first, because `main` has moved
  on, is written against the release being patched and reviewed as new code.
- Adds no feature, export, config key, or deprecation
- Changes a dependency only to fix a bug or a vulnerability, and only within the dependency's current MAJOR, outside the
  [exceptions](#exceptions)
- Changes no on-disk layout, needs no config change, and is safe to roll back to the release it patches

## Support

### Major lifecycle

Support is tied to the MAJOR. There are no separately designated LTS lines: the maintenance phase is the long-term support, and
every MAJOR gets it.

| Commitment        | Duration or rule                                                              |
| ----------------- | ----------------------------------------------------------------------------- |
| Active phase      | Until the next MAJOR ships, and at least 12 months. Every fix and feature, and security fixes of any severity. |
| Total support     | At least 24 months from `x.0.0` of the MAJOR |
| Maintenance phase | 12 months from the day the next MAJOR ships. Critical and High security fixes, [critical defects](#critical-defects), and regressions caused by a third-party change such as a Node.js security release. |
| End-of-life date  | Published when the MAJOR enters maintenance, and in every release's notes for its last three months. It can be extended, never brought forward. An end-of-life MAJOR gets no further releases. |
| Extension         | If a production deployment needs longer, MDK can extend the maintenance phase of a MAJOR, announced with its scope and new end-of-life date |
| Supported at once | At most one Active MAJOR and one in maintenance, plus any MAJOR under an extension |

### Where fixes ship

Fixes aren't backported to older MINOR releases of the Active MAJOR: move to the newest release of your MAJOR, which any release
upgrades to directly. If a MINOR in between migrates a store, the upgrade takes that migration too. Nothing forces an upgrade: pin
exact versions and commit the lockfile.

### Security fixes

Severity is the [CVSS v4][cvss] base score on the GitHub Security Advisory, in the standard bands: Critical 9.0 to 10.0, High 7.0
to 8.9, Medium 4.0 to 6.9, and Low 0.1 to 3.9. Severity is decided within the time the [security policy][security] sets. Fix targets
are calendar days from the severity decision:

| Severity | Fixed on              | Target               |
| -------- | --------------------- | -------------------- |
| Critical | Every supported MAJOR | PATCH within 14 days |
| High     | Every supported MAJOR | PATCH within 30 days |
| Medium   | Active MAJOR          | Next MINOR           |
| Low      | Active MAJOR          | Next MINOR or later  |

A [critical defect](#critical-defects) has no CVSS score. It is handled like a Critical issue: a PATCH on every supported MAJOR
within 14 calendar days of its classification.

A Critical or High fix isn't held for the train, and never ships only inside a release that also carries breaking changes. Every
security entry backed by a published advisory states its severity and the advisory ID in the changelog and release notes.

### Critical defects

A critical defect is a non-security bug that, in a supported configuration, can damage hardware, lose fleet control (curtailment
included), misdirect hashrate or payouts, or lose or corrupt stored data.

### Support table

This table is updated with every release.

| MAJOR | Phase       | Latest release | Active until                               | Maintenance until             |
| ----- | ----------- | -------------- | ------------------------------------------ | ----------------------------- |
| `1.x` | Active | `1.0.0` | `2.0.0` ships, no earlier than December 2027 | 12 months after `2.0.0` ships |
| `0.x` | End of life | `0.15.0` | `1.0.0` ships | No maintenance phase |

| File                              | Current schema generation                 |
| --------------------------------- | ----------------------------------------- |
| `mdk.yaml` | `apiVersion: mdk/v1` |
| `mdk-contract.json` | `contractVersion: "1"`, which is `mdk/v1` |
| `mdk-app.yaml`, `mdk-plugin.json`, `external-workers.json` | `mdk/v1`, with no `apiVersion` field yet |
| MDK Protocol envelope | `version` in each message |

## Deprecation

A deprecation tells users an interface will be removed in a future release and what replaces it, and ships in a MINOR or a MAJOR.
Every deprecation gets an ID, `MDK-DEP-NNNN`, assigned in order and never reused, and every marker carries it. A deprecation always
names a working replacement in the same release, unless a capability is retired outright, which the changelog then says. The
[deprecation checklist][releasing-deprecate] lists the steps a change author follows.

### How a deprecation is announced

| Where                        | Marker                                                             |
| ---------------------------- | ------------------------------------------------------------------ |
| Changelog and release notes  | An entry under `Deprecated` |
| Docs | From the first deprecation after `1.0.0`, a "Deprecated" badge with the ID on the interface's reference page, linking the replacement |
| Exports, UI props, and types | `@deprecated MDK-DEP-NNNN: use <replacement>. Removal: <version>.` |
| Gateway route and MCP tool   | `deprecated: true` in `mdk-plugin.json` and in the tool description |
| Whole package | Once it is retired, `npm deprecate` on every published version, naming the replacement and linking the migration guide. During the window, its exports and runtime carry the markers. |
| Node.js packages at runtime  | One warning per process, in this format: `[mdk] MDK-DEP-0002: API_BASE_URL is deprecated. Use MDK_API_URL.` |
| Runtime warning controls     | From the first deprecation after `1.0.0`, `MDK_NO_DEPRECATION=1` silences runtime warnings and `MDK_THROW_DEPRECATION=1` turns them into errors |
| `mdk` CLI | One `stderr` line per invocation, prefixed `warning: MDK-DEP-NNNN`. Never on `stdout`, so `--json` stays parseable, and the exit code is unchanged. |
| Gateway HTTP responses       | A [`Deprecation`][rfc-9745] header, a [`Sunset`][rfc-8594] header once a removal date is set, and `Link: <docs-url>; rel="deprecation"`, from the first deprecated Gateway route |
| Worker contract              | The Kernel logs one warning per Worker that registers with a deprecated schema generation |
| Manifests                    | From the first deprecation after `1.0.0`, `mdk validate` reports deprecated fields as warnings |

Deprecating an interface never deprecates a release. A deprecated interface is flagged where people meet it: the editor, the logs,
the CLI, the docs, and the changelog. npm is not one of those places, because an npm deprecation tells everyone who installs a
version not to use it and can't say which interface is the problem. An older MINOR of a supported MAJOR still works and upgrades
directly, so it is never npm-deprecated. `npm deprecate` on a version is kept for:

- A broken release, which the [release process][releasing] replaces with a PATCH
- A MAJOR at [end of life](#major-lifecycle)
- A retired package
- Every [`0.x` version](#starting-at-100)

### Deprecation window

| Rule             | Commitment                                                                     |
| ---------------- | ------------------------------------------------------------------------------ |
| Minimum window   | Six months and two MINOR releases from the deprecating release, whichever is longer. MDK never shortens it to make a release. |
| Removal          | For a Stable interface, only in a MAJOR whose ship date is after the window ends, and listed in its release candidate. The MAJOR announcement doesn't extend the window. |
| Experimental     | No window. A deprecated Experimental interface can be removed in any MINOR, under `Breaking changes (experimental)`. |
| While deprecated | Documented behavior unchanged, and the interface receives bug and security fixes |
| Stored data      | The migration that reads the old format is removed only in a MAJOR, like any deprecated interface, so every supported release upgrades directly |

### Deprecations register

Earliest removal is the first release the [deprecation window](#deprecation-window) allows.

| ID             | Interface                   | Replacement        | Deprecated in       | Earliest removal       | Status |
| -------------- | --------------------------- | ------------------ | ------------------- | ---------------------- | ------ |
| `MDK-DEP-0001` | Kernel store key `ork-capabilities` | `kernel-capabilities`, migrated automatically | `1.0.0` | `2.0.0` | Deprecated |
| `MDK-DEP-0002` | `VITE_API_BASE_URL` and `API_BASE_URL` environment variables | `VITE_MDK_API_URL` and `MDK_API_URL` | `0.7.0` | `2.0.0` | Deprecated |
| `MDK-DEP-0003` | `@tetherto/mdk-fonts` package | `@fontsource-variable/jetbrains-mono` with a local `@font-face` | `0.12.1` | `0.12.1` | Removed |
| `MDK-DEP-0004` | `contractVersion` in `mdk-contract.json` | `apiVersion: mdk/v1` | The `1.x` MINOR that adds `apiVersion` to the contract | `2.0.0` | Planned |
| `MDK-DEP-0005` | `getMetricCardValueColor` in `@tetherto/mdk-react-devkit` | The `isHighlighted` and `isTransparentColor` props of `MetricCard` | `0.14.0` | Any `1.x` MINOR | Deprecated |
| `MDK-DEP-0006` | A device's `info` block (`config.devices[].info` in `mdk.yaml`) | Device metadata, read as `metadata.<field>` | `0.15.0` | `2.0.0` | Deprecated |
| `MDK-DEP-0007` | `gatewayRedirectAuth()` in `@tetherto/mdk-ui-foundation` | `passwordAuth()` with `restore()` on an MDK Gateway; none for the legacy mining Gateway, whose sign-in is retired | `1.0.0` | `2.0.0` | Deprecated |

`MDK-DEP-0001` keeps its migration through all of `1.x`, so any release from `0.14.0` upgrades straight to any `1.x`, following the
[`1.0.0` migration guide][migration-v1]. Once the release its register row names drops it, an install still on `0.x` starts once
on any `1.x` before upgrading further.


## Compatibility and upgrades

### Vendor Workers and apps

The MDK team owns compatibility with listed vendor Workers and apps. A vendor doesn't have to update its repository when MDK
releases: the MDK team checks that the listed vendor Workers and catalog apps keep working on each new release, and contacts a
vendor only when its Worker or app needs a change.

| Step      | Who      | What                                                                       |
| --------- | -------- | -------------------------------------------------------------------------- |
| List      | MDK team | Each vendor Worker is listed in [`external-workers.json`][external-workers], pinned to a commit of the vendor's repository |
| Check     | MDK team | Before each release, every listed Worker is checked against it. The contract conformance check validates the Worker's `mdk-contract.json` against the release's schema, and also runs nightly. |
| Publish   | MDK team | The [supported Workers][supported-workers] list shows each listed Worker and the result of its check for the current release |
| Reach out | MDK team | If a release needs a change in a vendor's Worker or app, the MDK team tells the vendor before the release, with the change needed. The release notes name the affected Workers and apps. |
| Update    | Vendor   | Only when asked. The MDK team then moves the pin to the vendor's new commit. |

The Worker contract and the app interfaces are [Stable](#public-interfaces), so inside a MAJOR a release doesn't need a vendor
change. A MAJOR can, and so can an [exception](#exceptions). A vendor's `^1.y.z` dependency on `@tetherto/mdk-worker` or
`@tetherto/mdk-client` covers every later `1.x`, so its `package.json` doesn't change either.

A Worker or app that isn't listed is its author's responsibility. The Stable interfaces and the release notes tell the author what a
release changes.

When MDK moves this responsibility to vendors, a Worker or app states the MDK versions it supports in `package.json` and MDK tooling
checks the range. No date is set for the move, which is announced to the listed vendors and in the release notes before it takes effect.

```json
{
  "engines": { "node": ">=24", "mdk": "^1.0.0" },
  "dependencies": { "@tetherto/mdk-worker": "^1.0.0" }
}
```

### One version per stack

The supported configuration is every `@tetherto/mdk-*` package in a stack on the same version. That includes components on
different hosts: the Kernel, Gateway, app runtime, MCP server, Worker runtime, and UI. Each release is built and tested as one set,
and compatibility between packages from different releases is not developed, tested, or promised.

- Upgrade every MDK package in the stack to the same release, together
- Where a release is known to work alongside another version, its release notes say so. That statement covers that release only
  and is not a standing guarantee.
- The order, timing, and staging of a rollout at a site belong to the site's own runbook, not to this policy

### Migrations and generated projects

Every MAJOR ships:

1. A migration guide at `docs/guides/upgrade/v<major>.md`, such as the [`1.0.0` migration guide][migration-v1]: every breaking
   change, why, and what to do, in the changelog's `Removed → Replacement` format with deprecation IDs.
2. `mdk upgrade` steps for every mechanical change, such as a rename, a moved import, or a manifest field, once the command
   ships. The command updates `package.json` ranges, manifests, and imports, prints what it changed, and lists what's left to do
   by hand. Until then, the migration guide is applied by hand.
3. Data migrations for every changed store, run automatically at first start and safe to re-run.

Data migrations are one-way. A migration moves stored data forward to the new release, MDK ships no downgrade migration, and an
earlier release isn't guaranteed to read the migrated layout. A MINOR can migrate data as well as a MAJOR.

The way back is a backup. The release notes of a migrating release name the stores it changes and give the backup steps. The
earlier release can be reinstalled on that backup, and anything written after the upgrade is lost.

For a project created by `mdk create`:

- Templates depend only on packages published to npm, at `^<version>` of the release, never on a `file:`, `link:`, or workspace
  path, which leaves a dangling link when the target goes away
- A release that changes generator output in a way existing projects must follow lists the steps under
  `Upgrade steps for generated projects` in its changelog entry
- [`mdk doctor`][mdk-doctor] checks that every `@tetherto/mdk-*` dependency is installed from the registry at a version in the MAJOR
  the CLI runs, and names any that isn't

A release ships only after this upgrade test passes. CI doesn't run it yet.

```mermaid
flowchart LR
  subgraph From["Scaffold a dashboard, an app, and a Worker on"]
    P["previous MINOR"]
    F["x.0.0 of the<br/>current MAJOR"]
    L["final release of the<br/>previous MAJOR"]
  end
  From --> U["Upgrade to the candidate<br/>(migration guide if a<br/>MAJOR is crossed)"] --> B["install, build, test"] --> G{"Pass?"}
  G -->|"no"| X["Release blocked"]
  G -->|"yes"| OK["Release proceeds"]
```

### Runtime baseline

The [environment requirements][environment] list the Node.js lines each release supports. Raising the minimum is breaking and
ships in a MAJOR, except for a Node.js line past its upstream end of life: the changelog announces the drop when the line reaches
end of life, MDK prints a startup warning on it, and a MINOR may drop it six months later.

## Exceptions

These changes can break a Stable interface outside a MAJOR. Each is approved and named as an exception in the release notes.

| Exception             | When                                                                      |
| --------------------- | ------------------------------------------------------------------------- |
| Security              | A security fix changes a public interface in a MINOR or PATCH because no compatible fix exists |
| Vulnerable dependency | A dependency or peer dependency moves to a new MAJOR to fix a vulnerability with no fix in its current MAJOR |
| End-of-life runtime   | A Node.js line is dropped under the [runtime baseline](#runtime-baseline) rule |

A security or vulnerable-dependency exception is listed under both `Breaking changes` and `Security`. The
[security policy][security] covers disclosure.

## Starting at 1.0.0

`0.x` reaches end of life the day `1.0.0` ships, and every `0.x` version of every `@tetherto/mdk-*` package is
`npm deprecate`d with a message that points to the [`1.0.0` migration guide][migration-v1]. The guide lists every breaking change
since `0.14.0`.

Semantic Versioning, the deprecation window, the MAJOR lifecycle and support phases, and the security targets apply from `1.0.0`. The
two-week release candidate minimum and the three-month MAJOR announcement apply from `2.0.0`.

## Communication

| Channel                    | Carries                                    | Source of truth |
| -------------------------- | ------------------------------------------ | --------------- |
| `CHANGELOG.md` | Every release, in the layout the [`changelog` skill][changelog-skill] defines | Yes |
| GitHub Releases | One per tag: the changelog entry under the release notes header | No |
| This page | The phase and end-of-life date of each MAJOR, the next MAJOR window, and every deprecation ID | Yes |
| npm | Versions, dist-tags, and `npm deprecate` messages | No |
| GitHub Security Advisories | GHSA ID, CVE where assigned, severity, and affected and fixed versions per MAJOR | Yes |
| GitHub Discussions | MAJOR announcements | No |
| README | The current version, and links to this page and the support table | No |
| Runtime and CLI warnings | Deprecations. Maintenance PATCH releases also warn at startup during the last three months before end of life. | No |

## FAQ

| Question                                   | Answer                                     |
| ------------------------------------------ | ------------------------------------------ |
| Is there an LTS release? | Every MAJOR is long-term supported through its [maintenance phase](#major-lifecycle) |
| Do I have to upgrade every two weeks? | No. [Nothing forces an upgrade](#where-fixes-ship). |
| Will a fix be backported to the MINOR I'm on? | No. [Fixes ship in the newest release](#where-fixes-ship) of each supported MAJOR. |
| Can I go back after upgrading? | From a PATCH, yes. From a release that migrates data, [only from a backup](#migrations-and-generated-projects). |
| Does a big new feature mean a new MAJOR? | No. The [MAJOR tracks compatibility](#version-numbers), not the size of what is new. |
| How much notice do I get before something is removed? | The [deprecation window](#deprecation-window) |
| I'm still on `0.x`. What do I do? | [`0.x` is at end of life](#starting-at-100). Move to `1.x` with the [`1.0.0` migration guide][migration-v1]. |
| Will upgrading MDK break my generated dashboard, app, or Worker? | A Worker, no. A dashboard or an app's starter UI can need [upgrade steps](#public-interfaces), and you never recreate a project. |
| Why doesn't npm warn me that I'm on an older MINOR? | [Deprecating an interface never deprecates a release](#how-a-deprecation-is-announced) |
| I maintain a vendor Worker. Do I have to update it for every release? | No. The [MDK team checks listed Workers and apps](#vendor-workers-and-apps). |
| Is the UI covered by this policy? | Yes, at the [Experimental level](#public-interfaces) |

## Next steps

- [Upgrade from `0.x` to `1.0.0`][migration-v1]: every breaking change since `0.14.0` and what to do about it
- [Read the changelog][changelog]: every release's breaking changes, deprecations, and additions
- [Check the packages MDK ships][packages]: which packages are publishable and covered by this policy
- [Confirm the runtime baseline][environment]: the Node.js and npm range a release supports
- [Follow the release process][releasing]: how a version is cut, published, and deprecated on npm

## Links

[semver]: https://semver.org/
<!-- docs@tether.io: external link — preserve URL -->

[cvss]: https://www.first.org/cvss/v4-0/
<!-- docs@tether.io: external link — preserve URL -->

[rfc-9745]: https://www.rfc-editor.org/rfc/rfc9745
<!-- docs@tether.io: external link — preserve URL -->

[rfc-8594]: https://www.rfc-editor.org/rfc/rfc8594
<!-- docs@tether.io: external link — preserve URL -->

[changelog]: ../../CHANGELOG.md
<!-- docs@tether.io: changelog → https://github.com/tetherto/mdk/blob/v1.0.0/CHANGELOG.md -->

[releasing]: ../../RELEASING.md
<!-- docs@tether.io: releasing → https://github.com/tetherto/mdk/blob/v1.0.0/RELEASING.md -->

[releasing-deprecate]: ../../RELEASING.md#deprecating-an-interface
<!-- docs@tether.io: releasing-deprecate → https://github.com/tetherto/mdk/blob/v1.0.0/RELEASING.md#deprecating-an-interface -->

[releasing-roles]: ../../RELEASING.md#roles
<!-- docs@tether.io: releasing-roles → https://github.com/tetherto/mdk/blob/v1.0.0/RELEASING.md#roles -->

[security]: ../../SECURITY.md
<!-- docs@tether.io: security → https://github.com/tetherto/mdk/blob/v1.0.0/SECURITY.md -->

[migration-v1]: ../guides/upgrade/v1.md
<!-- docs@tether.io: migration-v1 → https://github.com/tetherto/mdk/blob/v1.0.0/docs/guides/upgrade/v1.md -->

[packages]: setup/packages.md
<!-- docs@tether.io: packages → reference/setup/packages -->

[environment]: setup/environment.md
<!-- docs@tether.io: environment → reference/setup/environment -->

[mdk-yaml]: setup/mdk-yaml.md
<!-- docs@tether.io: mdk-yaml → reference/setup/mdk-yaml -->

[protocol]: api/protocol-messages.md#envelope
<!-- docs@tether.io: protocol → reference/api/protocol-messages -->

[gateway]: ../guides/gateway/index.md
<!-- docs@tether.io: gateway → guides/gateway -->

[app-manifest]: ../guides/gateway/apps.md
<!-- docs@tether.io: app-manifest → guides/gateway/apps -->

[contract-schema]: ../../backend/core/mdk-worker/mdk-contract.schema.json
<!-- docs@tether.io: contract-schema → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/mdk-contract.schema.json -->

[external-workers]: ../../backend/workers/external-workers.json
<!-- docs@tether.io: external-workers → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/external-workers.json -->

[supported-workers]: workers/supported-workers.md
<!-- docs@tether.io: supported-workers → reference/workers/supported-workers -->

[cli]: command-line/cli.md
<!-- docs@tether.io: cli → reference/command-line/cli -->

[mdk-doctor]: command-line/cli.md#mdk-doctor
<!-- docs@tether.io: mdk-doctor → reference/command-line/cli -->

[mcp]: ../../backend/core/mcp/README.md
<!-- docs@tether.io: mcp → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mcp/README.md -->

[changelog-skill]: ../../skills/changelog/SKILL.md
<!-- docs@tether.io: changelog-skill → https://github.com/tetherto/mdk/blob/v1.0.0/skills/changelog/SKILL.md -->
