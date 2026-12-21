---
title: About MDK
description: Open, modular infrastructure for Bitcoin mining at any scale
docs@tether_slug: concepts/
lastReviewedAt: "1.0.0"
---

## Overview

This page introduces MDK: the problem it solves, what it ships, who it's for, and what you can build.

MDK, the Mining Development Kit, is an [open-source platform][licensing] that delivers a modern, transparent, and modular infrastructure for
Bitcoin mining operations. MDK enables Bitcoin mining operations to start small, scale smoothly, and remain in full control, without lock-in,
rewrites, or hidden complexity.

## The problem

The Bitcoin mining industry has long been constrained by closed systems, proprietary tooling, and vendor lock-in. MDK changes that.

## The solution

MDK delivers a modular mining stack that empowers operators and developers to build, monitor, control, and scale mining operations with full ownership:
from a single device to gigawatt-scale facilities, without architectural rewrites.

MDK ships in conceptual layers, each containing one or more packages ([the MDK stack][mdk-stack] maps each layer to its packages):

1. [Orchestration Kernel][kernel-section]
2. [Universal SDK][universal-sdk-section]
3. [MDK App Toolkit][mdk-app-toolkit-section]

They communicate through the **MDK Protocol**. Browsers reach the Kernel through the Gateway, which MDK ships and which serves the apps your team
builds; [AI agents][ai-agents-section] reach it instead through the standalone MCP server. MDK ships authentication and authorization at every tier:
the Kernel issues the tokens and needs one on every request past sign-in, and the Gateway, the MCP server, and the Kernel all judge a caller against
the one `spec.rbac` policy in `mdk.yaml`. Your team defines [identities, roles, and trusted connections][site-security].
Tying everything together is a **single contract per device type**: the same
[`mdk-contract.json`][capability-contract] is designed to serve the UI (data labels), the Kernel (validation rules), and AI agents (reasoning
context). Today the Worker runtime runs from it and Kernel validates commands against the capabilities it declares; UI and
agent tooling don't read it yet.

### The orchestration Kernel

The [Kernel][kernel-concept] is distributed as [`@tetherto/mdk-kernel`][architecture-kernel]. It's the central coordination engine of MDK
and serves as a controller: it knows which devices are online, routes commands to the right place, monitors health, and collects performance data.

`@tetherto/mdk-kernel` communicates with Workers, never devices directly, through a standardized language called the **MDK Protocol**, a common set
of messages every Worker in the system understands, regardless of the device manufacturer or model behind it. Adding a new device type never impacts
`@tetherto/mdk-kernel` thanks to the Worker, a
device-specific translator that sits between the Kernel and your hardware: it speaks the MDK Protocol upward, and the device's native API downward.

The Kernel is **pull-only** and **device-agnostic**. [Its write-command log recovers][storage-recovery] from a clean stop or a
crash the store survives, and a `SIGKILL` can leave the store unusable.

Learn more about the [internal modules, recovery flows, and protocol specs][kernel-modules] that back those guarantees.

### The universal SDK

`@tetherto/mdk-client` is the universal SDK: a connection library that handles the connection details applications need to talk to
`@tetherto/mdk-kernel`.

- **Node.js today**: `@tetherto/mdk-client` ships as a Node.js package. The transport and protocol are designed to allow
  future clients in other languages (Python, Go, and others) without changes to Kernel or the protocol itself.
- **Lazy connection handling**: connects on first use and reconnects on the next call after a failure; the client's
  [transport details][client-transport] cover retries and recovery.
- **No lock-in**: developers bring their own stack and connect via the SDK. No framework requirements.

### MDK App Toolkit

For teams that want to ship fast, the [**MDK App Toolkit**][app-toolkit] is the optional, batteries-included application
layer that sits on top of `@tetherto/mdk-kernel`. It ships as:

- **Frontend tools**: a headless state brain ([`@tetherto/mdk-ui-foundation`][ui-foundation]), framework adapters
([`@tetherto/mdk-react-adapter`][react-get-started] for React today), and a production-tested React UI Kit
([`@tetherto/mdk-react-devkit`][react-get-started]) for dashboards
- **Backend tools**: the Gateway itself, a Fastify server that forwards requests to app runtimes and caches responses for routes that declare it;
  apps add the routes and aggregations. There is no Express adapter today.
- **Apps**: [a publishable package of routes and UI][whats-an-app], whose `mdk-plugin.json` declares its own routes and whose
  `ui/` module declares the pages and panels a dashboard mounts. Third parties can publish whole features, routes, and UI
  together, without forking the Gateway.

The Gateway is the recommended integration path for applications, but nothing above the Gateway is required: for lightweight tools, standalone
scripts, or CI/CD integrations, [`@tetherto/mdk-client`][mdk-client] can talk to Kernel directly. Worker-scoped operations
(device provisioning, a device's history, a Worker's own records) also go through the Kernel, which routes each to the Worker that owns it;
[when to use which][client-paths] is covered by the client's own guide.

## Who MDK is for

MDK is built for everyone involved in mining Bitcoin:

- **Mining operators**: monitor and control fleets with real-time dashboards. Get fleet-wide summaries (total
hashrate, power usage, temperature alerts) across all your sites.
- **Hardware manufacturers**: integrate new devices by building a Worker and writing one
[`mdk-contract.json`][capability-contract]. No involvement from MDK maintainers needed.
- **Software developers**: build custom mining applications in any language, or leverage the
[MDK App Toolkit][app-toolkit]'s frontend and backend tools for rapid development
- **AI/Automation teams**: [connect intelligent agents][ai-agents-section] that can monitor and diagnose device
issues autonomously, and act on them under the write rules you set: an approval-gated action or the operator agent waits for
an operator to approve, while a direct command runs as soon as `spec.rbac` allows it

## Architecture overview

`@tetherto/mdk-kernel` is [the Kernel][architecture-kernel]. [`@tetherto/mdk-client`][mdk-client] is the protocol connector every caller uses
to reach it. Above those layers, the supported development path builds at these levels:

- **Gateway**: the [Gateway][gateway-concept] serves the stack's apps; each app has its own `@tetherto/mdk-client` and does its own
  fleet aggregation. The Gateway signs callers in and checks
  [a route against `spec.rbac`][app-auth] before a controller runs. AI agents can drive the fleet over MCP, a standalone
  [`@tetherto/mdk-mcp`][mcp-readme] process that derives tools from an app's routes.
- **MDK App Toolkit**: sits on top of the Gateway. Adds publishable apps for declarative route extensions and frontend
  packages ([`@tetherto/mdk-ui-foundation`][ui-foundation], React adapter, React UI kit) for teams building operator dashboards.

Below the Kernel, **devices are the source of truth**. The actual hardware state is reported by the Worker
to `@tetherto/mdk-kernel`, which orchestrates a synchronized view across the fleet.

Each layer names its canonical doc in [the MDK stack][mdk-stack]. The [round trip][round-trip] traces one command end to end, and the
[Workers discovery model][discovery-model] covers how Kernel finds Workers across local, same-process, and DHT modes.

## AI-ready with unified intelligence

MDK is designed from the ground up for [AI-driven operations][ai-agents-docs]. Rather than bolting AI on as an afterthought,
intelligence is woven directly into the device definition itself.

In addition to the technical schemas, a device's contract file ([`mdk-contract.json`][capability-contract]) can carry guidance
written for people and agents:

- **Safety rules**: for example, "Outlet temperature > 85°C requires immediate intervention"
- **Operational constraints**: for example, limits on command frequency, power thresholds, cooling requirements
- **Troubleshooting guides**: if/then recovery steps an AI agent can diagnose against autonomously

This guidance is free text: nothing enforces it. Kernel checks a command against the contract's declared command name and
params (required, type, allowed values, `min`/`max`), not against the written constraints, so a frequency limit or cooling
rule holds only if the Worker or the caller applies it. A recovery action an agent takes is a write like any other: it waits
for an operator only when it goes through an approval-gated action or the operator agent.

The intent is that an AI agent connecting to MDK wouldn't need a separate knowledge base or custom prompts per device: the
same contract that Kernel already validates commands against would also determine how AI reasons about that hardware. That
wiring is not built yet: [MCP tools][ai-agents-docs] today come from a hand-authored manifest or an app's routes, not from a
Worker's contract.

## What you can build

- Operational dashboards (hashrate, power, temperature)
- Multi-site views, from [an application that calls each site's Gateway][multi-site]
- Alerts and notifications for critical device events
- Overheating detection and automated remediation
- AI-driven autonomous monitoring, with human-approved control actions
- Custom analytics and reporting pipelines
- White-labeled hosted mining platforms
- Third-party device integrations and apps

## Scaling

MDK [scales][scaling] naturally without architectural changes:

- **More devices?** Add more Workers. Each Worker owns a specific set of devices, and `@tetherto/mdk-kernel` routes commands to
the right one automatically.
- **More sites?** Each physical site runs its own `@tetherto/mdk-kernel` instance, each behind its own Gateway. No MDK component
aggregates across sites: that view is your own application code calling each site's Gateway and merging the results.
- **Site isolation**: `@tetherto/mdk-kernel` instances are fully independent. A problem at one site has zero impact on any other.

## What runs, and what you build with

### Runtime components

- [Dashboard][dashboard-runtime]: presents app UIs and calls the Gateway over HTTP
- [Gateway][gateway-concept]: authenticates HTTP callers, checks access, and forwards requests to apps in a CLI-managed stack
- [Apps][app-development]: run business logic in their own processes and query the Kernel through the Node.js client
- [Kernel][kernel-concept]: coordinates Workers and authorizes device operations
- [Workers][worker-runtime]: adapt device APIs and declare telemetry and commands
- [MCP server][mcp-readme]: exposes authorized tools to agents

### Developer tools and libraries

- [CLI][cli-reference]: scaffolds, validates, runs, and inspects a stack
- [Node.js client][mdk-client]: calls the Kernel from apps and backend services
- [UI toolkit][react-get-started]: provides components, hooks, and state for dashboards and app UIs

## Next steps

Learn more about:

- [Architecture][architecture]
- [MDK App Toolkit][app-toolkit]
- [Connecting intelligent agents][ai-agents-docs]

## Links

[licensing]: ../../LICENSE
<!-- docs@tether.io: licensing → https://github.com/tetherto/mdk/blob/v1.0.0/LICENSE -->

[kernel-section]: #the-orchestration-kernel
[universal-sdk-section]: #the-universal-sdk
[mdk-app-toolkit-section]: #mdk-app-toolkit
[ai-agents-section]: #ai-ready-with-unified-intelligence

[mdk-client]: ../../backend/core/client/README.md
<!-- docs@tether.io: mdk-client → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md -->

[client-transport]: ../../backend/core/client/README.md#transport-details
<!-- docs@tether.io: client-transport → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md#transport-details -->

[client-paths]: ../../backend/core/client/README.md#when-to-use-which-client-path
<!-- docs@tether.io: client-paths → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md#when-to-use-which-client-path -->

[kernel-concept]: ../../backend/core/kernel/README.md
<!-- docs@tether.io: kernel-concept → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md -->

[gateway-concept]: ../../backend/core/gateway/README.md
<!-- docs@tether.io: gateway-concept → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md -->

[capability-contract]: ../../backend/workers/README.md#3-mdk-contractjson
<!-- docs@tether.io: capability-contract → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/README.md#3-mdk-contractjson -->

[architecture-kernel]: ../../backend/core/kernel/README.md
<!-- docs@tether.io: architecture-kernel → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md -->

[kernel-modules]: ../../backend/core/kernel/README.md#architecture
<!-- docs@tether.io: kernel-modules → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#architecture -->

[storage-recovery]: the-storage-model.md#whats-authoritative-and-whats-cached
<!-- docs@tether.io: storage-recovery → concepts/the-storage-model#whats-authoritative-and-whats-cached -->

[whats-an-app]: whats-an-app.md
<!-- docs@tether.io: whats-an-app → concepts/whats-an-app -->

[app-auth]: ../guides/gateway/apps.md#auth-and-permissions
<!-- docs@tether.io: app-auth → guides/gateway/apps#auth-and-permissions -->

[app-toolkit]: app-toolkit.md
<!-- docs@tether.io: app-toolkit → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/app-toolkit.md -->

[ui-foundation]: ../../ui/packages/ui-foundation/README.md
<!-- docs@tether.io: ui-foundation → reference/ui -->

[mcp-readme]: ../../backend/core/mcp/README.md
<!-- docs@tether.io: mcp-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mcp/README.md -->

[react-get-started]: ../../ui/README.md
<!-- docs@tether.io: react-get-started → https://github.com/tetherto/mdk/blob/v1.0.0/ui/README.md -->
<!-- mdk-monorepo: tutorials/ui/react parked on the docs site; restore the slug rewrite when it is unparked -->

[mdk-stack]: architecture.md#the-stack
<!-- docs@tether.io: mdk-stack → concepts/architecture#the-stack -->

[round-trip]: architecture.md#the-round-trip
<!-- docs@tether.io: round-trip → concepts/architecture#the-round-trip -->

[discovery-model]: ../../backend/workers/docs/architecture.md#discovery-model
<!-- docs@tether.io: discovery-model → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/architecture.md#discovery-model -->

[ai-agents-docs]: ../../backend/core/mcp/README.md
<!-- docs@tether.io: ai-agents-docs → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mcp/README.md -->

[scaling]: scalability.md
<!-- docs@tether.io: scaling → concepts/scalability -->

[multi-site]: ../guides/deployment/benchmark-results.md#multi-site-aggregation-lives-in-your-application
<!-- docs@tether.io: multi-site → guides/deployment/benchmark-results#multi-site-aggregation-lives-in-your-application -->

[architecture]: architecture.md
<!-- docs@tether.io: architecture → concepts/architecture -->

[dashboard-runtime]: ../../examples/mdk-ui-shell-template/README.md
<!-- docs@tether.io: dashboard-runtime → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mdk-ui-shell-template/README.md -->

[app-development]: ../guides/gateway/apps.md
<!-- docs@tether.io: app-development → guides/gateway/apps -->

[worker-runtime]: ../../backend/workers/README.md
<!-- docs@tether.io: worker-runtime → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/README.md -->

[cli-reference]: ../reference/command-line/cli.md
<!-- docs@tether.io: cli-reference → reference/command-line/cli -->

[site-security]: ../guides/security/index.md
<!-- docs@tether.io: site-security → guides/security -->
