---
title: Install the CLI
description: "[⏱️ ~3 min] Get `mdk` installed and verified from npm"
docs@tether_slug: guides/cli/run-with-npm
lastReviewedAt: "1.0.0"
---

## TL;DR

> Run from any folder: `npm install -g` puts `mdk` in npm's global folder (`npm prefix -g`), not in a project. A source
> checkout runs its install line from the clone's root, `mdk/`.

- Install `mdk` on your PATH with `npm install -g @tetherto/mdk-cli`

## Overview

`mdk` is MDK's command-line tool for standing up and operating a stack from your terminal. It scaffolds a stack
(`mdk create`), boots it (`mdk run`), and reports its health (`mdk status`), all driven by the `mdk.yaml` spec
`mdk onboard` writes for you.

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]

## Install

Install the published CLI from npm. A source checkout is only needed to work on the CLI itself.

<Steps>

<Step>

### Put `mdk` on your PATH

> [!NOTE]
> If `mdk --version` already prints a version, skip to verifying your install.

#### A. Install from npm

```bash
npm install -g @tetherto/mdk-cli
```

> [!TIP]
> This installs the newest published release. To install a specific release, add its version after the package name, for
> example `npm install -g @tetherto/mdk-cli@1.0.0`, and follow the docs for that release.
>
> `npx @tetherto/mdk-cli <command>` [runs a single command without installing anything globally][run-with-npx], which
> suits CI and one-off scaffolding.

#### B. Install from a source checkout

Contributors who are changing the CLI's own source build it and link that build onto their PATH instead.

```bash
git clone https://github.com/tetherto/mdk.git
cd mdk
npm install && cd packages/cli && npm run build && npm link && cd ../..
```

The last line starts and ends in `mdk/`, so you can rerun it after a `git pull` or a tag checkout. Its `npm install`
installs every workspace, which the CLI's sibling packages need. npm 11 can print
[`npm warn install-scripts` lines][cli-install-scripts] naming packages such as `esbuild`.

A CLI built from source scaffolds from the checkout's own templates, so `mdk create app`, `mdk create dashboard`, and
`mdk onboard` need the checkout's UI packages built. Build them once from `mdk/`:

```bash
npm run setup:ui && npm run build:ui
```

Without them, `mdk create app` skips the starter UI and prints that command, and `mdk create dashboard` and `mdk onboard`
create the dashboard, which doesn't run until the packages are built.

To pin a tagged release, pick a tag from [mdk tags][mdk-tags] and check it out before installing, for example
`git checkout -b local/v1.0.0 v1.0.0`.

</Step>

<Step>

### Verify the install

```bash
mdk --version
```

It prints the installed version, for example `1.0.0`.

</Step>

<Step>

### Run project commands from your project

Commands such as `mdk skill add` and `mdk onboard` write into your current directory, so run them from the app or UI
project you are working in. `mdk --version`, `mdk version`, `mdk help` and `--help` read no project, so they work from
any directory.

</Step>

</Steps>

## Command groups

Commands grouped by purpose:

| Group  | Commands                                                                                                                         |
| ------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Set up | `mdk onboard`                                                                                                                    |
| Build  | `mdk create worker\|app\|dashboard`, `mdk add app\|worker <source>`, `mdk remove app <name>`, `mdk validate app\|worker [name]` |
| Run    | `mdk run [target] [name]`, `mdk stop`, `mdk restart`, `mdk status`, `mdk doctor`                                                 |
| Auth   | `mdk rbac init\|apply\|show`, `mdk user`, `mdk serviceaccount`, `mdk login`, `mdk logout`, `mdk whoami`                          |
| Other  | `mdk skill add`, `mdk version`, `mdk help`                                                                                       |

The [CLI's command surface][cli-reference] documents the full flag reference.

## Update

```bash
npm install -g @tetherto/mdk-cli
```

> [!TIP]
> This replaces the installed CLI with the newest published release. To move to a specific release, install it by version,
> for example `npm install -g @tetherto/mdk-cli@1.0.0`, and follow the docs for that release.

### Update a source checkout

How a [source checkout](#b-install-from-a-source-checkout) updates depends on whether it tracks `main` or is pinned to a
tag. Run every command from the repository root, `mdk/`, and build only the CLI workspace: `npm run build` at the root
builds every workspace in the monorepo.

On `main`, pull the latest commits:

```bash
git pull
npm install && npm --workspace packages/cli run build
```

On a pinned tag, such as a `local/v0.15.0` branch, `git pull` fails with `There is no tracking information for the current
branch`, since a branch created from a tag tracks no remote branch. Fetch the tags and check out the new one instead, for
example `v1.0.0`:

```bash
git fetch --tags
git checkout -b local/v1.0.0 v1.0.0
npm install && npm --workspace packages/cli run build
```

The earlier `npm link` still points at `packages/cli`, so `mdk --version` reports the new version without linking again.

## Uninstall

```bash
npm rm -g @tetherto/mdk-cli
```

## Next steps

- Try the [demo][try-the-demo] to see a stack running end to end
- [Run a Worker][run-your-worker] in a stack with a dashboard and an agent, with no app code
- [Create the first operator][first-operator] once a stack runs, so the dashboard and every route have someone to sign in as
- [Build with your agent][agent-skills] so a coding agent knows MDK conventions

## Links

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->

[mdk-tags]: https://github.com/tetherto/mdk/tags
<!-- docs@tether.io: external link — preserve URL -->

[agent-skills]: ../ui/agent-skills.md
<!-- docs@tether.io: agent-skills → guides/ui/agent-skills -->

[cli-reference]: ../../reference/command-line/cli.md
<!-- docs@tether.io: cli-reference → reference/command-line/cli -->

[cli-install-scripts]: ../../reference/command-line/cli.md#build
<!-- docs@tether.io: cli-install-scripts → reference/command-line/cli#build -->

[first-operator]: ../security/create-the-first-operator.md
<!-- docs@tether.io: first-operator → guides/security/create-the-first-operator -->

[try-the-demo]: ../../tutorials/run-a-site.md
<!-- docs@tether.io: try-the-demo → tutorials/run-a-site -->

[run-with-npx]: run-with-npx.md
<!-- docs@tether.io: run-with-npx → guides/cli/run-with-npx -->

[run-your-worker]: run-your-worker.md
<!-- docs@tether.io: run-your-worker → guides/cli/run-your-worker -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->
