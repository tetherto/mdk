# MDK

[![Release](https://img.shields.io/github/v/release/tetherto/mdk?display_name=tag&style=flat-square)](https://github.com/tetherto/mdk/releases/tag/v1.0.0)
[![CI](https://img.shields.io/github/actions/workflow/status/tetherto/mdk/ci.yml?branch=main&label=CI&style=flat-square&logo=github)](https://github.com/tetherto/mdk/actions/workflows/ci.yml)
[![CodeQL](https://github.com/tetherto/mdk/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/tetherto/mdk/actions/workflows/github-code-scanning/codeql)
[![Documentation](https://img.shields.io/badge/docs-mdk.tether.io-2ea44f?style=flat-square)](https://docs.mdk.tether.io)

## Overview

> 🚀 MDK v1 is stable: its public APIs keep to [semantic versioning](docs/reference/releases.md#stability-levels) across every `1.x` release 🚀

The Mining Development Kit is an open-source, modular, and extensible foundation for building Bitcoin mining operations tools.

Connect hardware through Workers, build apps for your site, and give operators a dashboard or agent interface:

- Monitor mining infrastructure
- Control devices and containers
- Collect telemetry and operational data
- Build custom mining applications and integrations

## Quickstart

Start with the [first-app tutorial](docs/tutorials/build-your-first-app.md): it installs the `mdk` CLI, then creates and runs a site.

## Get started

MDK runs as a set of processes. Pick how to start them:

| How it starts       | Pick it when                                        | Start here            |
|---------------------|-----------------------------------------------------|-----------------------|
| The `mdk` CLI: `mdk onboard` or a hand-written `mdk.yaml` → `mdk run` | You're new, or building a Worker, app, or dashboard  | [First-app tutorial](docs/tutorials/build-your-first-app.md) |
| PM2, from a clone of the MDK repo | For a production layout with each service as a supervised process | [Run the demo](docs/tutorials/run-a-site.md) |
| A host script (advanced) | You boot an existing CLI project from your own Node.js code or supervisor | [Start apps from code](docs/guides/gateway/apps.md#start-apps-from-code) |

| You want to …                 | Start here                                                        |
| ----------------------------- | ----------------------------------------------------------------- |
| Install and use `mdk`         | [CLI setup](docs/guides/cli/install.md), or [run it with npx](docs/guides/cli/run-with-npx.md) |
| Build with an agent           | [Install MDK skills](docs/guides/ui/agent-skills.md)              |
| Discover integrations         | [Supported Workers](docs/reference/workers/supported-workers.md) for miners, pools, and more; the [package catalog](docs/reference/setup/packages.md) for libraries |
| Build or install an app       | [App development](docs/guides/gateway/apps.md) and [available apps](docs/reference/apps/supported-apps.md) |
| Build an operator dashboard   | [Dashboard tutorial](docs/tutorials/build-a-dashboard.md)         |
| Integrate with MDK            | [Build a Worker](docs/guides/workers/build-a-worker.md): connect hardware and software |
| Join the marketplace          | [Release your Worker or app](CONTRIBUTING.md#release-a-worker-or-app) |

## The MDK stack

MDK is fully composable, requiring only the Kernel, the Workers for your devices, and one way in (the Node.js client, the Gateway, or the MCP server); [add the rest as you need them](docs/concepts/architecture.md#how-it-works).

|Part          | Needed                | Add it when                                                        |
| ------------ | --------------------- | ------------------------------------------------------------------ |
| Kernel       | Always                | It coordinates every Worker and runs unchanged in every deployment |
| Workers      | To connect anything   | You connect a device family, pool, or other system |
| Node.js client | A way in            | Scripts, CI, or lightweight tools talk to the Kernel directly |
| Gateway      | A way in; needed for apps' HTTP routes | You want HTTP routes, caching, or apps |
| Apps         | Optional, served over HTTP by the Gateway or to agents by the MCP server | You add business logic behind routes |
| Dashboard and UI toolkit             | Optional, over the Gateway's HTTP | Operators need a browser UI |
| MCP server   | A way in, standalone  | AI agents need fleet access |

[Workers adapt devices](backend/workers/README.md#how-workers-fit-into-mdk) to the Kernel. The Kernel coordinates capabilities
declared by any Worker. Apps use the [Node.js client to query the Kernel](docs/concepts/control-plane.md#read-requests) and
[implement business logic](docs/guides/gateway/apps.md#22-write-a-controller) in their own runtime;
the Gateway [exposes their HTTP routes](docs/guides/gateway/apps.md#declare-and-mount-it) (Gateway and app contracts remain separate).
[Dashboards use HTTP](docs/concepts/control-plane.md#connection-direction), and agents can connect through the
[standalone MCP server](backend/core/mcp/README.md#ai-agents-and-the-mcp-server).

> In a [CLI-configured stack](docs/reference/command-line/cli.md#auth), the Kernel issues access tokens; the Gateway, MCP server, and Kernel enforce your site's access policy.
> You define the [identities, roles, and trusted connections](docs/guides/security/index.md).

MDK emerged to control bitcoin mining hardware and simplify pool access, but what you integrate is in your hands.
From robotics to greenhouse environmental controls, you could build apps for a range of purposes. If you implement a Worker and declare
its capabilities, then the Kernel can coordinate it.

MDK is deliberately agnostic; the following table includes the stack's compatible formats that you can adopt, not required standards.

| Surface      | Owning reference                               | Compatible standard or surface                        |
| ------------ | ---------------------------------------------- | ----------------------------------------------------- |
| CLI          | [Commands and options](docs/reference/command-line/cli.md) | [`mdk --help`](docs/reference/command-line/cli.md#global-flags) |
| Apps         | [App routes and packaging](docs/guides/gateway/apps.md) | [JSON Schema](backend/core/app-runtime/mdk-plugin.schema.json) for the route table; each app may generate its own [OpenAPI 3.1](docs/reference/api/gateway-http.md#example-apps) document from it |
| Gateway      | [HTTP entry point and authentication](backend/core/gateway/README.md) | [OpenAPI 3.1](docs/reference/api/gateway-http.md) for built-in HTTP, generated |
| Kernel and Workers | [Message envelope](docs/reference/api/protocol-messages.md) | AsyncAPI or JSON (compatible/not shipped) |
| Worker capabilities | [Device contracts](backend/workers/README.md) | [JSON Schema](backend/core/mdk-worker/mdk-contract.schema.json) |
| Node.js SDK  | [Client API](backend/core/client/README.md)     | TypeDoc or API Extractor (compatible/not shipped) |
| MCP          | [Agent tools](backend/core/mcp/README.md)       | [`tools/list`](backend/core/mcp/README.md#tool-exposure)|
| UI toolkit   | [Components, hooks, and state](ui/README.md)    | [Generated type and component registries](ui/AGENTS.md#machine-readable-artifacts) |


## Build and develop

Working on MDK itself? Follow the [contribution guide](CONTRIBUTING.md#development-environment-setup) for source setup, builds, and checks.

## Links

- [Report a security issue](SECURITY.md): follow the **private disclosure process**
- [Learn about MDK](docs/concepts/about.md)
- Join the [community](https://discord.com/invite/tetherdev)
- Start with the [user docs](https://docs.mdk.tether.io/) or [browse this repo's documentation](docs/README.md):
  - The [architecture overview](docs/concepts/architecture.md) explains the runtime boundaries
  - [Deploy a site](docs/guides/deployment/index.md): choose a deployment shape
  - [Register a Worker](CONTRIBUTING.md#list-a-worker): connect your hardware or software with MDK
  - [Register an app](CONTRIBUTING.md#list-an-app): drive MDK traffic to your app
- Get help: [report a problem](https://github.com/tetherto/mdk/issues)
- [Track changes](CHANGELOG.md), the [release and deprecation policy](docs/reference/releases.md), and each MAJOR's
  [support dates](docs/reference/releases.md#support-table)

Released under the [Apache 2.0 license](LICENSE). Built with contributions from the Mining Operations team.
