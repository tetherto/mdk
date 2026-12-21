---
title: Run a multi-Worker site as supervised services
description: Boot multiple backend Workers under PM2, each connected to mock hardware, for a complete end-to-end site with supervisor-managed restarts
docs@tether_slug: guides/deployment/run-all-workers-site
notes: in mdk detailed operational changes are kept in package docs to prevent drift from the runnable source
lastReviewedAt: "1.0.0"
---

This page directs you to the correct location for the prerequisites, setup, run command, and troubleshooting.

## Overview

Use the [MVP site example][site-backend-example], MDK's example mining site in `examples/mvp-site`, when you want to run a demo for multiple
configured Workers across device families, several miner brands, mining pools, and a powermeter, each supervised as its own separate process. Each
talks to mock hardware that speaks the real wire protocol. The site app surfaces all device data through a single `/site` HTTP API. The mocks, the
Kernel, the Gateway, an MCP server that serves the site as tools for AI agents on `:3101`, and a [private HyperDHT bootstrap][site-backend-dht] on
loopback each run as their own process too.

This example runs the [local topology][deployment-topologies] under PM2 supervision. Use this when:

- You want to explore a multi-Worker site and its telemetry in one running system
- You need supervisor-managed restarts and logs, and want to restart one service without restarting the others
- You are testing PM2 orchestration before deploying to hardware, or want a production-like layout for Gateway and Workers
- You want real driver code running its full connect, collect, and command paths (only the endpoints are localhost mocks instead of hardware)
- You want the site app as a starting point for your own `/site` API

> [!NOTE]
> You have a choice of [deployment topologies][deployment-topologies] from single-process to distributed microservices.

> [!NOTE]
> This example's [`config/site.deploy.json`][site-backend-config] sets `discovery` to `"local"` by default (Kernel and Workers share
> one machine, discovery via shared directory). Setting it to `"dht"` moves discovery onto Hyperswarm so Workers can run on separate
> hosts, but the example's own README doesn't walk through that mode end-to-end.

## Run the example

> Run from `examples/mvp-site` in an MDK checkout. Runtime: PM2. State goes to `.site-data` there, and the Kernel key is
> written to `~/.mdk/.kernel-key`.

Follow its [README][site-backend-example]:

- Start with the [prerequisites][site-backend-prerequisites]
- Run [setup][site-backend-setup] (`npm run setup`), which writes the config files `npm start` reads
- Use [PM2][site-backend-pm2] for local process supervision on one host, and check `pm2 list` shows every app `online`
- Work through [troubleshooting][site-backend-troubleshooting] if one doesn't

> [!WARNING]
> The example's demo users share the published password `mdk-site-demo`, `admin` included, so anyone who can reach port
> `3000` can sign in as `admin`. Its Gateway listens on `127.0.0.1` only. Before opening it to a network, remove the shared
> `rbac.password` from `config/site.deploy.json` and restart the `kernel` role (`pm2 restart kernel`), so each
> user gets a random password, readable in `.site-data/credentials/users.json`. The [site security blueprint][security]
> covers hardening a site you expose.

## Next steps

- Understand the trade-offs between [deployment topologies][deployment-topologies]
- [Register a single miner][miner-how-to] before building a site config
- Extend the Gateway HTTP API with [custom plugins][apps]
- Browse the [functions][mdk-functions] that wire together the [Kernel][kernel-concept], [device Workers][workers-concept], and the [Gateway][gateway-concept] HTTP API
- Build your own [Worker from scratch][build-a-worker]

## Links

[deployment-topologies]: ../../concepts/deployment-topologies.md
<!-- docs@tether.io: deployment-topologies → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/deployment-topologies.md -->

[miner-how-to]: ../miners/index.md
<!-- docs@tether.io: miner-how-to → guides/miners -->

[apps]: ../gateway/apps.md
<!-- docs@tether.io: apps → guides/gateway/apps -->

[site-backend-example]: ../../../examples/mvp-site/README.md
<!-- docs@tether.io: site-backend-example → https://github.com/tetherto/mdk/tree/v1.0.0/examples/mvp-site -->

[site-backend-prerequisites]: ../../../examples/mvp-site/README.md#prerequisites
<!-- docs@tether.io: site-backend-prerequisites → https://github.com/tetherto/mdk/tree/v1.0.0/examples/mvp-site#prerequisites -->

[site-backend-pm2]: ../../../examples/mvp-site/README.md#start-the-site
<!-- docs@tether.io: site-backend-pm2 → https://github.com/tetherto/mdk/tree/v1.0.0/examples/mvp-site#start-the-site -->

[site-backend-setup]: ../../../examples/mvp-site/README.md#setup
<!-- docs@tether.io: site-backend-setup → https://github.com/tetherto/mdk/tree/v1.0.0/examples/mvp-site#setup -->

[site-backend-troubleshooting]: ../../../examples/mvp-site/README.md#troubleshooting
<!-- docs@tether.io: site-backend-troubleshooting → https://github.com/tetherto/mdk/tree/v1.0.0/examples/mvp-site#troubleshooting -->

[site-backend-dht]: ../../../examples/mvp-site/README.md#private-hyperdht-bootstrap
<!-- docs@tether.io: site-backend-dht → https://github.com/tetherto/mdk/tree/v1.0.0/examples/mvp-site#private-hyperdht-bootstrap -->

[site-backend-config]: ../../../examples/mvp-site/config/site.deploy.json.example
<!-- docs@tether.io: site-backend-config → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/config/site.deploy.json.example -->

[mdk-functions]: ../../../backend/core/mdk/README.md
<!-- docs@tether.io: mdk-functions → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/README.md -->

[kernel-concept]: ../../../backend/core/kernel/README.md
<!-- docs@tether.io: kernel-concept → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md -->

[workers-concept]: ../../../backend/workers/README.md
<!-- docs@tether.io: workers-concept → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/README.md -->

[gateway-concept]: ../../../backend/core/gateway/README.md
<!-- docs@tether.io: gateway-concept → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md -->

[build-a-worker]: ../workers/build-a-worker.md
<!-- docs@tether.io: build-a-worker → guides/workers/build-a-worker -->

[security]: ../security/index.md
<!-- docs@tether.io: security → guides/security -->
