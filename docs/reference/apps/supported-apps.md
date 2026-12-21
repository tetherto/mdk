---
title: Supported apps
description: The apps MDK ships, where each one documents its routes, and how to get them
docs@tether_slug: reference/apps/supported-apps
---

## Overview

A Gateway serves exactly the apps your stack declares in [`spec.apps[]`][stack-apps], and nothing else. Each app MDK ships
lives in its own repository, installs through [`mdk onboard`][mdk-onboard] or [`mdk add app`][cli-add], and is declared by its package
name (`@tetherto/mdk-app-<name>`).

An app's `spec.apps` entry sets where the Gateway serves its routes; [declaring and mounting an app][declare-app] covers the
default path and `mount`.

> [!IMPORTANT]
> These apps are deliberately slim demonstrations of a stack serving routes end to end, not reference architecture.
> The [apps guide][apps-guide] is the pattern to build your own app on.

## Availability

For apps in the [`mdk onboard`][mdk-onboard] catalog, select by name when it sets up your stack; onboard installs each
from its repository and writes its `spec.apps` entry, `mount` included.

To add any app, including those on this page, to an existing stack, run
`mdk add app github:tetherto/<repository>`. Each app installs from its public repository; none is on npm yet.

> [!NOTE]
> The agent app's browser panel, [`@tetherto/mdk-ui-agent`][ui-agent-readme], is a separate package and is on npm.

## Apps

| App                | Package                 | Repository                | What it demonstrates    | Mount        |
| ------------------ | ----------------------- | ------------------------- | ----------------------- | ------------ |
| `agent`            | `@tetherto/mdk-app-agent` | [`mdk-app-agent`][mdk-app-agent] | A chat API with SSE message streams and approval round-trips for write tools                                        | `/`, because its UI calls `/agent/sessions…` at the Gateway root |
| `operation-center` | `@tetherto/mdk-app-operation-center` | [`mdk-app-operation-center`][mdk-app-operation-center] | Dashboard pages for one site: overview, efficiency, a rack and miner explorer, container detail, and power commands | The default, `/apps/operation-center` |
| `reporting-tool`   | `@tetherto/mdk-app-reporting-tool` | [`mdk-app-reporting-tool`][mdk-app-reporting-tool] | Dashboard pages with operations and financial reports for one site, from history the app keeps in its own store | The default, `/apps/reporting-tool` |

Each repository's README carries the app's route table, configuration, and errors.

## What an app still needs after you install it

`mdk add app` and `mdk onboard` install the package and write its `spec.apps` entry. They do not write files an app
reads from your project — that is yours to do, and each app's README says what it wants. Both commands print a note for
a catalog app that needs one.

| App              | Still needs                                                                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reporting-tool` | A site config and a hardware catalog in your project, at the paths its `config` block names (`config/site.json` and `config/hardware-catalogue.json` by default): the site it reports on, its mining units, meters, pool and market devices, and the miner models they run. See [Run it on a real site][reporting-tool-config], on the model of `dev/config/` in the app's repository. Without them the app does not start (`ERR_CONFIG_MISSING`) and its routes answer `503`; the rest of the stack runs. |

An app that cannot start does not stop the rest of the stack: `mdk run` says which one it was, the Gateway answers
`503` on its routes, and it joins by itself once it can start. `mdk run app <name>` fails outright, since that app is
what you asked for.

## Next steps

- [Declare an app in your stack][apps-guide]: the manifests, controllers, and how a stack runs them
- [Render the agent chat][ui-agent-readme]: the npm package that pairs with the `agent` app, and what it shows without one
- [Read a minimal app end to end][mdk-app-demo]: a routes-only example outside the `mdk onboard` catalog; install it with
  `mdk add app github:tetherto/mdk-app-demo`

## Links

[apps-guide]: ../../guides/gateway/apps.md
<!-- docs@tether.io: apps-guide → guides/gateway/apps -->

[cli-add]: ../command-line/cli.md#mdk-add-app-source-and-mdk-add-worker-source
<!-- docs@tether.io: cli-add → reference/command-line/cli#mdk-add-app-source-and-mdk-add-worker-source -->

[declare-app]: ../../guides/gateway/apps.md#declare-and-mount-it
<!-- docs@tether.io: declare-app → guides/gateway/apps#declare-and-mount-it -->

[mdk-onboard]: ../../guides/cli/install.md#command-groups
<!-- docs@tether.io: mdk-onboard → guides/cli/run-with-npm#command-groups -->

[mdk-app-agent]: https://github.com/tetherto/mdk-app-agent
<!-- docs@tether.io: mdk-app-agent → https://github.com/tetherto/mdk-app-agent -->

[mdk-app-demo]: https://github.com/tetherto/mdk-app-demo
<!-- docs@tether.io: mdk-app-demo → https://github.com/tetherto/mdk-app-demo -->

[mdk-app-operation-center]: https://github.com/tetherto/mdk-app-operation-center
<!-- docs@tether.io: mdk-app-operation-center → https://github.com/tetherto/mdk-app-operation-center -->

[mdk-app-reporting-tool]: https://github.com/tetherto/mdk-app-reporting-tool
<!-- docs@tether.io: mdk-app-reporting-tool → https://github.com/tetherto/mdk-app-reporting-tool -->

[reporting-tool-config]: https://github.com/tetherto/mdk-app-reporting-tool#run-it-on-a-real-site
<!-- docs@tether.io: reporting-tool-config → https://github.com/tetherto/mdk-app-reporting-tool#run-it-on-a-real-site -->

[stack-apps]: ../setup/mdk-yaml.md#7-apps-the-app-entry
<!-- docs@tether.io: stack-apps → reference/setup/mdk-yaml#7-apps-the-app-entry -->

[ui-agent-readme]: ../../../ui/packages/ui-agent/README.md
<!-- docs@tether.io: ui-agent-readme → https://github.com/tetherto/mdk/blob/v1.0.0/ui/packages/ui-agent/README.md -->
