---
title: The integration model
description: What MDK can be extended with, and through which extension point
docs@tether_slug: concepts/the-integration-model
lastReviewedAt: "1.0.0"
---

## Overview

This page explains what MDK can be extended with, and through which extension point. MDK is extended at the Worker and
Gateway tiers; the Kernel is unchanged:

| Aspect                      | Worker Plugin | App |
| --------------------------- | ------------- | --- |
| Extends                     | The Worker tier | The Gateway tier |
| Declares itself with        | `mdk-contract.json` (the Worker contract) | `mdk-app.yaml`, plus `mdk-plugin.json` for the route table |
| That declaration is read by | The Worker runtime (handlers, polling, retention), the CLI (validate, run), and Kernel through the capabilities the Worker reports | The app runtime (routes, config), the Gateway (route table only), and the MCP server (tools) |
| Job                         | Speak one device family's native protocol; expose it as telemetry + commands | Add an HTTP route: aggregate, authenticate, or otherwise sit between a caller and `@tetherto/mdk-client` |
| Shipped as                  | A package a stack declares under `spec.workers`, [installed from its source](#where-a-workers-package-comes-from) | A package a stack declares under `spec.apps`, installable with `mdk add app` |

> [!NOTE]
> ["Worker Plugin"][glossary] refers to the **Worker Plugin** package on disk
> ([`mdk-contract.json`][contract-schema] plus its handler files).

## Where a Worker's package comes from

A [vendor-built Worker][supported-workers] installs from its maker's own repository. A Tether-built Worker
ships with a bundled mock and is a workspace of the MDK repository (not on npm). `mdk onboard` clones the repository at
the CLI's release tag into `~/.mdk/src/mdk-<tag>`, installs only the selected Workers' dependencies there, and links each
Worker into the project with a `file:` dependency. `mdk run` and a host script in the project both load the Worker
through that link.

A service outside the project gets the Worker the same way: a `file:` dependency on the Worker's folder in that clone, such as
`<clone>/backend/workers/miners/avalon` ([the Worker catalog][catalog-full] gives each Worker's folder), plus `@tetherto/mdk-worker` from npm, and
`@tetherto/mdk-core` only if the service also hosts the Kernel, runs `worker.js`, or publishes its Worker key for local discovery. Keep the clone
outside the service's folder; otherwise npm resolves the Worker's dependencies from the registry, where `@tetherto/mdk-worker-mock` is not
published.

## `mdk-plugin.json` gets the same treatment, for an app's routes

An app's route table declares its routes (`id`, `handler`, `http.method`/`http.path`, response schema,
constraints, examples, errors, `safety`). The app runtime reads it to mount routes and validate the
manifest shape at load time, the Gateway reads it to know where to forward, and the MCP server reads it to derive its tools;
nothing about it is hand-wired into the Gateway's own code path per app.

## Workers are not only hardware

A Worker Plugin wraps whatever answers to "one device, one connection, one set of telemetry/commands"; that's
just as often a non-hardware integration:

- A **pool API** Worker: telemetry is your hashrate/earnings from the pool's own API, "commands" might be switching
  pool workers (hashing accounts) between pools
- An **accounting sync** Worker: telemetry is a ledger balance or a sync status pulled from a third-party service

Both get the exact same treatment from Kernel as a physical miner: identity, capabilities, telemetry pull, command
dispatch. Kernel does not know or care that there is no hardware behind either one.

## What this buys you

Write the integration once (one Worker Plugin per device family, one app per product surface you ship) and
every consumer built against the standard round trip works with it for free: the same dashboard code, the same
agent tooling, the same Gateway auth model, regardless of which device family or which route it's actually talking
to underneath.

## Next steps

- [Build a Worker Plugin][build-a-worker] for a new device family
- Understand the [app authoring flow][apps]: build it, publish it, install it
- Understand [the storage model][storage-model]: what a Worker Plugin decides to persist
- Understand [architecture][architecture]: where both extension points sit in the round trip

## Links

[architecture]: architecture.md
<!-- docs@tether.io: architecture → concepts/architecture -->

[glossary]: ../reference/glossary.md
<!-- docs@tether.io: glossary → reference/glossary -->

[contract-schema]: ../../backend/core/mdk-worker/mdk-contract.schema.json
<!-- docs@tether.io: contract-schema → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/mdk-contract.schema.json -->

[storage-model]: the-storage-model.md
<!-- docs@tether.io: storage-model → concepts/the-storage-model -->

[build-a-worker]: ../guides/workers/build-a-worker.md
<!-- docs@tether.io: build-a-worker → guides/workers/build-a-worker -->

[apps]: ../guides/gateway/apps.md
<!-- docs@tether.io: apps → guides/gateway/apps -->

[supported-workers]: ../reference/workers/supported-workers.md#who-maintains-a-worker
<!-- docs@tether.io: supported-workers → reference/workers/supported-workers#vendor-built-workers -->
<!-- mdk-monorepo: the docs site's Supported Workers page is the generated card list, which has no "Who maintains a Worker" heading -->
[catalog-full]: ../../backend/workers/docs/supported-workers.md
<!-- docs@tether.io: catalog-full → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/supported-workers.md -->
