---
title: Run the CLI with npx
description: "[⏱️ ~2 min] Run one `mdk` command from the registry without installing it"
docs@tether_slug: guides/cli/run-with-npx
lastReviewedAt: "1.0.0"
---

## TL;DR

> Run project commands from your project folder (holding `mdk.yaml`). Runtime: `mdk run`, started through `npx`. The Kernel
> key is written to `.mdk/kernel.key`; `npx` keeps the CLI in npm's cache (`~/.npm/_npx`), not your project.

- `npx --yes @tetherto/mdk-cli <command>` runs one `mdk` command with nothing installed on your PATH
- Pin an exact version in CI so every run executes the same build, for example `npx --yes @tetherto/mdk-cli@1.0.0 doctor`
- The authorization gate still applies, however the CLI was started: `mdk run` needs a policy that binds the CLI. `mdk onboard`
  writes that binding; a hand-written `mdk.yaml` needs `mdk rbac init` first

## Overview

`npx` fetches the published CLI into the npm cache and runs it once. That suits commands that need no project, such as
`mdk skill add` or `mdk create worker`, checks in CI against a committed `mdk.yaml`, and trying a version before you adopt it.
For day-to-day operation of a stack, [install the CLI][cli-install] instead: every `npx` call resolves the package again, and
`mdk run` keeps the terminal in the foreground, by default, for as long as the stack is up.

Packages scaffolded this way depend on the published MDK packages, so the project's own `npm install` reaches the registry.
That differs from a source checkout, where `mdk create worker` links the packages in the checkout.

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- Network access to the npm registry on the first run of each version
- `git` and HTTPS access to GitHub, when `mdk onboard` or `mdk add` installs a Worker or app from GitHub

The first run downloads the CLI and the MDK runtime it bundles. Later runs of the same exact version reuse the npm cache.

## Run a command

In your project folder, once `npm install` has run, try `mdk doctor` to check your environment. It reads the project on
disk and never contacts the stack, so it works before the stack runs:

```bash
npx --yes @tetherto/mdk-cli doctor
```

`mdk status` checks the running stack as well, and [exits `5`][cli-status] until every component is up.

`--yes` skips the install prompt that `npx` shows before fetching a package it has not seen; npm assumes it when standard
input is not a terminal.

> [!TIP]
> Without a version, `npx` runs the newest published release, unless the project has `@tetherto/mdk-cli` installed. When
> `mdk onboard` or `mdk create` creates the project's `package.json`, it lists the CLI in `devDependencies`, so `npx`
> runs that installed copy. Neither adds or updates the CLI dependency in an existing `package.json`. To run a specific
> release either way, add its version after the package name, for example `npx --yes @tetherto/mdk-cli@1.0.0 doctor`.

`mdk onboard` runs in the directory you are working in; every other project command also takes `--dir <path>` to point at a
project elsewhere. Only `mdk --version` and `mdk version` are global.

## Choose the binary explicitly

When the binary name matters, for example in a script that calls `mdk` by name, use the package form:

```bash
npx --yes -p @tetherto/mdk-cli mdk --version
```

## Use it in CI

Pin an exact version. A tag such as `@latest` or a caret range can resolve to a build already in the runner's cache, so two
runners can execute different builds from the same workflow line; an exact version forces one build everywhere. The repo's
own [link checker][linkinator-pin] is pinned for the same reason.

Replace `<version>` with the exact published CLI version your workflow uses, for example `1.0.0`:

```bash
npm ci                                                                # mdk doctor checks the installed packages
npx --yes @tetherto/mdk-cli@<version> validate worker <worker-name>   # a Worker named in mdk.yaml
npx --yes @tetherto/mdk-cli@<version> doctor
```

In a Worker or app package's own repository, check the package directory with `--path`:

```bash
npx --yes @tetherto/mdk-cli@<version> validate worker --path .
npx --yes @tetherto/mdk-cli@<version> validate app --path .
```

A listing request is reviewed against the [listing criteria][listing-criteria], which add flags to these commands; run each one as the
criteria give it.

- Cache `~/.npm` between jobs so later runs skip the download
- Pass `--prefer-online` when a run must re-check the registry rather than trust the cache
- Run only non-interactive commands: `mdk validate`, `mdk doctor`, `mdk status`, and `mdk run` against a committed `mdk.yaml`.
  Run `mdk onboard` interactively before committing the configuration.
- Start the stack with `mdk run --detach` so it does not block the job, wait for it with `mdk status --wait`, run your
  checks, then stop it with `mdk stop`. A detached run needs `pm2` on the runner's `PATH`: [running in the background][cli-run]
  covers the rest.

## What still applies

`npx` changes how the CLI starts, not what it enforces. A fresh stack is set up in the same order as with an installed
`mdk`, each step from the project directory or with `--dir`:

```bash
npx --yes @tetherto/mdk-cli onboard       # interactive: writes mdk.yaml, binds the CLI to admin, grants each installed app
npx --yes @tetherto/mdk-cli rbac init     # only if onboarding warned an app is not granted, or mdk.yaml is hand-written
npx --yes @tetherto/mdk-cli run
```

Then, from a second terminal, [create the first operator][first-operator] the same way:
`npx --yes @tetherto/mdk-cli user add <name> --admin`. It prompts for the password; with no terminal, as in CI, pipe it in with
`--password-stdin`. The [site security blueprint][site-security] covers what
`spec.rbac` holds and how to go beyond the starter policy.

## Troubleshooting

### Missing project configuration

`mdk status` reports a missing `mdk.yaml`; it does not create one.

Expected output from `mdk status` when `mdk.yaml` is missing:

```text
MDK status  (no stack)
<directory>

Environment
  Node             v24.x.x     ok
  npm              v11.x.x     ok
  Package manager  npm
  Spec             mdk.yaml    missing
  Dependencies     0 declared  ok
  PM2              x.x.x       ok
    No mdk.yaml found in <directory>.
    Run `mdk onboard` to create one.

Stack
  Running  not running
  Kernel   down  not running
  Gateway  down  no mdk.yaml — gateway port unknown
  Workers  0/0 registered  0 devices
  Apps     0/0 running

! Health: down
```

`mdk status` exits with a non-zero code here. Without pm2 installed, the PM2 row reads `not found` and names
`npm install -g pm2` as the fix for `mdk run --detach`.

Running `mdk run` or `mdk rbac init` without `mdk.yaml` fails:

```text
error: No mdk.yaml found in <directory>.
Run `mdk onboard` to create one.
```

For an existing project, check that you are in its directory or pass `--dir <path>`. If you deleted `mdk.yaml`, restore it
from Git or a backup to recover the project's configuration.

For a new project, run onboarding from the project directory:

```bash
npx --yes @tetherto/mdk-cli onboard
```

Onboarding interactively creates `mdk.yaml` and `package.json`. It creates a new configuration; it does not recover a deleted one.

### Kernel refuses to start because the policy binds nobody

`mdk onboard` writes the initial policy binding, so this happens with a hand-written `mdk.yaml`. Without a binding, `mdk run`
[refuses to boot the Kernel][cli-run] with an error that starts `spec.rbac binds`.

Initialize the policy, then start the stack from the project directory:

```bash
npx --yes @tetherto/mdk-cli rbac init
npx --yes @tetherto/mdk-cli run
```

### Onboarding exits without creating a project

`mdk onboard` is interactive only and needs a terminal. Run it locally in a terminal, then commit the generated configuration for
CI, or set the project up in CI with the [commands that need no terminal][cli-onboard].

### Dashboard template cannot be fetched

`mdk create dashboard` fetches its template from GitHub at the tag matching the CLI version. Check that `git` is on your PATH
and that you can reach GitHub. A named dashboard lands in `apps/<name>`.

### Dashboard dependencies fail to install

On npm 11.0 to 11.5 the first `npm install` in the dashboard crashes on peer resolution.
`mdk create dashboard` retries with `--legacy-peer-deps` and prints that it did, so the npm error above
that line can be ignored. If the retry fails too, the command reports npm's exit code and leaves the
scaffold in place: upgrade to npm 11.6 or newer and run `npm install` in `apps/dashboard`.

### npm offers an upgrade to npm 12

Stay on npm 11 to avoid [npm 12 restrictions on Git dependencies][npm-version]. The upgrade notice does not require action.

## Next steps

- [Install the CLI][cli-install]: put `mdk` on your PATH for daily use
- [Run a mining site end to end][try-the-demo]: see a stack running with mock hardware
- [Explore CLI commands and flags][cli-reference]: the full command surface

## Links

[listing-criteria]: ../../../CONTRIBUTING.md#listing-criteria
<!-- docs@tether.io: listing-criteria → support/community/contributing#listing-criteria -->

[cli-install]: install.md
<!-- docs@tether.io: cli-install → guides/cli/run-with-npm -->

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->

[linkinator-pin]: ../../reference/maintainers/linters.md#nightly-and-pr-diff-link-verification--linkinator
<!-- docs@tether.io: no parity link -->

[site-security]: ../security/index.md
<!-- docs@tether.io: site-security → guides/security -->

[try-the-demo]: ../../tutorials/run-a-site.md
<!-- docs@tether.io: try-the-demo → tutorials/run-a-site -->

[cli-reference]: ../../reference/command-line/cli.md
<!-- docs@tether.io: cli-reference → reference/command-line/cli -->

[cli-onboard]: ../../reference/command-line/cli.md#mdk-onboard
<!-- docs@tether.io: cli-onboard → reference/command-line/cli#mdk-onboard -->

[cli-run]: ../../reference/command-line/cli.md#mdk-run-target-name
<!-- docs@tether.io: cli-run → reference/command-line/cli#mdk-run-target-name -->

[cli-status]: ../../reference/command-line/cli.md#mdk-status
<!-- docs@tether.io: cli-status → reference/command-line/cli#mdk-status -->

[first-operator]: ../security/create-the-first-operator.md
<!-- docs@tether.io: first-operator → guides/security/create-the-first-operator -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->
