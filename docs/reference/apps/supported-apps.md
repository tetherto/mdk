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

[stack-apps]: ../setup/mdk-yaml.md#7-apps-the-app-entry
<!-- docs@tether.io: stack-apps → reference/setup/mdk-yaml#7-apps-the-app-entry -->

[ui-agent-readme]: ../../../ui/packages/ui-agent/README.md
<!-- docs@tether.io: ui-agent-readme → https://github.com/tetherto/mdk/blob/v0.15.0/ui/packages/ui-agent/README.md -->
