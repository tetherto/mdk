---
title: Run a mining site end to end
description: "[⏱️ ~3 min] From git clone to a live site with miner, pool, and power-meter Workers, mock hardware, a browser dashboard, and an AI agent answering questions about the fleet"
docs@tether_slug: tutorials/run-a-site
lastReviewedAt: "1.0.0"
---

> [!NOTE]
> If Kernel, Gateway, Worker, manager, or thing are unfamiliar, [terminology][terminology] defines them.

## Overview

This tutorial runs the [MVP site example][mvp-site-example], MDK's example mining site in `examples/mvp-site`, end to end: Whatsminer, Antminer, and
SealMiner Workers, Ocean, EMCD, SpiderPool, and Foundry pool Workers, and a SATEC powermeter Worker, each backed by a mock that speaks the real wire
protocol, plus a Gateway HTTP API and a React dashboard, all supervised by PM2.

What you'll have at the end:

- Mock miners, four mock pool APIs, and a mock powermeter, each driven by the real Worker driver code against a localhost mock
  instead of hardware
- A Gateway API on `:3000` serving the site app's `/site/*` routes, listed in the [site app's HTTP reference][mvp-site-http-api]
- A React dashboard on `:3000` with Dashboard, Containers, Miners, Power & Sensors, Pools, Control, and Activity pages
- One MCP surface on `:3101` exposing the site as tools for AI agents, served by a standalone MCP process: a hand-authored,
  agent-contract tool set alongside the site app's own routes, read off the same route table the Gateway forwards

The steps below install the example, start it, open the dashboard, connect an agent to its tools, and stop it.

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- PM2 (`npm install -g pm2`)
- `jq`, for the sign-in and overview commands
- Network access to npm and GitHub, where `npm run setup` fetches the Worker packages

<Steps>

<Step>

### Install the example

#### 1.1 Clone the repo

```bash
git clone https://github.com/tetherto/mdk.git
cd mdk
```

#### 1.2 Run setup

```bash
cd examples/mvp-site
npm run setup
```

> Run every later command from `examples/mvp-site`. Runtime: PM2. State goes to `.site-data` there, and the Kernel key is
> written to `~/.mdk/.kernel-key`, which a reset leaves in place.

`setup` first copies the committed `*.json.example` config files into place without overwriting any that already exist
(the same step `npm run setup:config` runs on its own), then installs [`backend/core`][backend-core],
[`backend/workers`](../../backend/workers/README.md), the UI workspace packages, and this example's own dependencies.

> [!NOTE]
> The script walks several workspaces; first run takes 1-2 minutes.

</Step>

<Step>

### Start the site

```bash
npm start
```

[`start.js`][mvp-site-start] generates `deploy/ecosystem.config.js` from [`config/site.deploy.json`][mvp-site-deploy-config], starts the PM2
apps, then exits — PM2 itself keeps the processes running in the background.

```bash
pm2 list      # dht-bootstrap, mocks, mocks-antminer, mocks-sealminer, mocks-ocean, mocks-satec, mocks-emcd, mocks-spiderpool, mocks-foundry, kernel, worker, worker-antminer, worker-sealminer, worker-ocean, worker-satec, worker-emcd, worker-spiderpool, worker-foundry, app-site, gateway, mcp
```

> [!WARNING]
> PM2 identifies processes by role name and shares one daemon across every project on the machine. Starting this site while another
> site that uses the same roles (`mocks`, `kernel`, `gateway`, `mcp`) is running restarts that site's processes instead of starting
> new ones, and stopping either site removes both. Stop the other site first, with `npm run stop:pm2` from its directory.

Wait for every app to show `online`, then open `http://localhost:3000/` in a browser and sign in as one of the example's
[demo users][mvp-site-users]. The dashboard shows live hashrate, power, active alerts, and pool stats.

> [!IMPORTANT]
> PM2 showing every app `online` means the processes started, not that the site has fully settled. The pool Workers tick their
> mock fetch/save cycle every 10 seconds, SpiderPool spaces its API requests one second apart, and Kernel's local-discovery scan
> runs every 4 seconds, so `/site/overview` can report zero miners, pools, and powermeters, or fewer than 4 pools, for 15-20 seconds
> after `pm2 list` goes green. If the first response comes back short or empty, rerun both commands below, the sign-in included.

> [!WARNING]
> `mdk-site-demo` is a published password shared by every demo user, `admin` included, so anyone who can reach port `3000`
> can sign in as `admin`, and passwords cross plain HTTP in the clear. The Gateway listens on `127.0.0.1` only (`gateway.host`
> in `config/site.deploy.json`). Before opening it to a network, remove the shared `rbac.password` and restart the `kernel`
> role (`pm2 restart kernel`), so each user gets a random password, readable in
> `.site-data/credentials/users.json`. Then
> [bind the Gateway to the machine's address][mvp-site-remote]. Bound to every interface (`0.0.0.0`) instead, it answers
> `403 ERR_GATEWAY_HOST_NOT_ALLOWED` to any `Host` but loopback until the address clients use is in `gateway.allowedHosts`.
> That check stops a DNS-rebinding page in a browser from reading the site. It doesn't protect the password on either bind,
> because a client that sends a loopback `Host` passes it, so list only the names clients use and leave the check on. The
> [site security blueprint][security] covers hardening a site you expose.

Verify via the API. App routes need a signed-in user, so sign in first and send the access token. `viewer` is the
read-only [demo user][mvp-site-users]; any of the others works too.

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"viewer","password":"mdk-site-demo"}' | jq -er .accessToken)

curl -s -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/site/overview | jq '{miners: (.miners|length), pools: (.pools|length), powermeters: (.powermeters|length)}'
```

Expected output:

```text
{
  "miners": 10,
  "pools": 4,
  "powermeters": 1
}
```

> [!NOTE]
> [`config/devices.json`][mvp-site-devices-config] seeds five Whatsminer miners, three Antminer miners,
> two SealMiner miners, and one powermeter by default. Add or remove entries there to resize the fleet;
> [configuring devices][mvp-site-devices] describes
> the format. The four pools aren't seeded devices: each pool Worker reports one account from its section of
> [`config/site.deploy.json`][mvp-site-deploy-config].

Once the Kernel marks a Worker `DEAD` or `TERMINATED`, its miners are missing from `miners` and the overview lists it in
`unavailableWorkers` with that state, for example `{ "workerId": "whatsminer-m56s-telemetry-flow", "reason": "DEAD" }`, so an outage
doesn't read as an empty site. Each of its devices you may read is listed in `unavailableDevices` with
`status: "offline"` and `stale: true`, and `totals.unavailableDeviceCount` counts them. Before that, the Worker can
already be listed with a Kernel error code as its `reason`, such as `ERR_WORKER_NOT_ROUTABLE`, and no `unavailableDevices`. A command
the Kernel refuses, such as one for a device that doesn't exist, answers `404` for an unknown device or Worker and `422`
otherwise, with the Kernel's error code in the body.

</Step>

<Step>

### (Optional) Explore the UI pages

The Dashboard, Containers, Miners, Power & Sensors, Pools, Control, and Activity pages are all served from `ui/dist` via the
Gateway on the same `:3000` port. The Pools page lists the Ocean, EMCD, SpiderPool, and Foundry accounts side by side; the
Power & Sensors page charts the SATEC meter's power series over time. [UI pages][mvp-site-ui] describes what each one shows.

</Step>

<Step>

### (Optional) Report a real pool account

The EMCD, SpiderPool, and Foundry Workers read their API credentials from the environment, never from `config/site.deploy.json`.
With the variables unset, each Worker logs a warning and authenticates with its package's public mock credentials, which only the
bundled mock accepts.

| Pool       | Environment variables                             | Accounts setting                                                  |
| ---------- | ------------------------------------------------- | ----------------------------------------------------------------- |
| EMCD       | `EMCD_API_KEY`, `EMCD_API_SECRET`                 | `emcd.pool.accounts`: sub-account IDs, empty for the main account |
| SpiderPool | `SPIDERPOOL_ACCESS_KEY`, `SPIDERPOOL_PRIVATE_KEY` | `spiderpool.pool.accounts`: sub-account names                     |
| Foundry    | `FOUNDRY_API_KEY`                                 | `foundry.pool.accounts`: sub-account names, required              |

To switch one pool to the live API, set its variables in the shell you run `npm start` from, then in `config/site.deploy.json`
remove that pool's `pool.apiUrl` so the Worker uses its package default, set `pool.accounts`, and remove its `mocks-emcd`,
`mocks-spiderpool`, or `mocks-foundry` entry from `pm2.roles`. Run `npm run stop:pm2` and `npm start` to apply it. The
[pool config reference][mvp-site-pool-config] covers every setting.

</Step>

<Step>

### Ask a coding agent about the fleet

The `mcp` process started in step 2 serves the site as tools on `:3101`. It is the same standalone server that `mdk run mcp`
starts for a project scaffolded with the CLI; here the example launches it as a PM2 process.

Connect your coding agent to the server. [`.mcp.json.example`][mvp-site-mcp-json] holds the entry. The server asks for a
bearer token, which it made on its first start in `.site-data/mcp/token`; the entry reads it from `MDK_SITE_MCP_TOKEN`. For
an agent that reads a project-level `.mcp.json` (such as Claude Code), copy the entry, export the token, and start the agent
from the example directory:

```bash
cp .mcp.json.example .mcp.json
export MDK_SITE_MCP_TOKEN="$(cat .site-data/mcp/token)"
claude
```

Accept the `mdk-site-agent-tools` server if prompted, then confirm it shows as connected.

For any other MCP client, add `http://127.0.0.1:3101/mcp` as an HTTP server in its MCP settings, with the header
`Authorization: Bearer <token>`. Without it the server answers `401`.

Ask these three questions in order:

| Prompt                                             | Tool the agent calls | What comes back                                                         |
| -------------------------------------------------- | -------------------- | ----------------------------------------------------------------------- |
| `How is the site doing right now?`                 | `summarize_site`     | 8 Workers and 15 devices (10 miners, 4 pools, 1 powermeter), all online |
| `Which three miners are running the hottest?`      | `rank_devices`       | `AM-001`, `AM-002`, and `AM-003` at 97 °C                               |
| `What power mode is WM-001 in, and how hot is it?` | `get_device`         | `normal` mode, 92.9 °C                                                  |

The wording and figures may vary slightly depending on your model and mock seeds, but your agent should call these tools and
report figures like those in the table. The mock miners of one model report the same readings, so ties in the ranking are expected.

> [!NOTE]
> The MCP server withholds write tools by default, so an agent can read the fleet but cannot change it: asking it to reboot a miner
> finds no tool to call. The example's `act_device` tool is declared but not served. See [tool exposure][mcp-tool-exposure] to
> enable writes, and the [conversational operator agent][agent-guides] for a human approval gate on them.

The server carries two tool sources:

- A hand-authored tool set with agent-contract metadata ([`backend/mcp-plugins/site/mcp-plugin.json`][mvp-site-mcp-plugin]) giving an agent
  summary-first, closed-vocabulary tools (`summarize_site`, `count_devices`, `list_devices`,
  `get_device`, `rank_devices`) instead of raw route exports
- The site app's own `/site/*` routes, read off the same route table the Gateway forwards and converted into tools

Point an MCP client at that URL and it can query the fleet. The MCP server itself has no approval step: once write tools are
enabled, a call runs as soon as the client sends it, and only the [operator agent][agent-guides] adds a human approval. This
local site admits its own processes through the trusted-keys directory on this machine; a hardened Kernel restricts the MCP
connection through [Kernel's caller allowlist][mcp-allowlist].

</Step>

<Step>

### Stop the site

```bash
npm run stop:pm2
```

This stops and removes every PM2-managed process for this site: the [private DHT bootstrap][mvp-site-dht], mocks, Workers, Kernel, the site
app, Gateway, and the MCP server.

> [!NOTE]
> The PM2 daemon itself stays running in the background after this (`pm2 list` is empty, but `pm2 ping` still answers). That's expected,
> since PM2 manages processes across every project on the machine, not just this one. If it ever becomes unresponsive, see
> [stale PM2 processes][mvp-site-stale-pm2] for `pm2 kill`, which stops PM2 itself, not just this site.

</Step>

</Steps>

## What just happened

1. **Setup** seeded the local config from the committed `*.example` files, then installed [`backend/core`][backend-core],
   [`backend/workers`](../../backend/workers/README.md), the UI workspace packages, and this example.
2. **Mock hardware**: PM2's `mocks`, `mocks-antminer`, `mocks-sealminer`, `mocks-ocean`, `mocks-emcd`, `mocks-spiderpool`,
   `mocks-foundry`, and `mocks-satec` roles each started a mock server (Whatsminer, Antminer, and SealMiner miners, the Ocean,
   EMCD, SpiderPool, and Foundry pool APIs, and a SATEC powermeter) speaking the real wire protocol, so the Worker drivers run
   their true connect, collect, and command paths against them.
3. **Kernel**: the `kernel` role started the orchestration layer in local-discovery mode, watching a shared directory for Workers to
   publish their RPC keys to.
4. **Workers**: the Worker roles each started one Worker and published its RPC key for the Kernel to discover:
   - `worker`, `worker-antminer`, and `worker-sealminer` host the Whatsminer, Antminer, and SealMiner plugins, which come from
     external git packages, through this example's own adapters. Each builds its device list from `config/devices.json`.
   - `worker-ocean` hosts the external Ocean plugin through its adapter, and `worker-emcd`, `worker-spiderpool`, and
     `worker-foundry` host the external EMCD, SpiderPool, and Foundry plugins through
     [`backend/pool-adapter.js`][mvp-site-pool-adapter]. Each pool Worker is one logical device that polls its pool's API.
   - `worker-satec` hosts the in-repo SATEC powermeter Worker on `WorkerRuntimeV2` through
     [`backend/satec-adapter.js`][mvp-site-satec-adapter], which builds its device list from `config/devices.json`.
5. **App and Gateway**: the `app-site` role ran the site app, whose [route table][mvp-site-app-routes] declares its handlers, in its own app
   runtime, and the `gateway` role mounted that app's routes at `/` and the built UI from `ui/dist`, then opened the HTTP server on `:3000`,
   forwarding each `/site/*` request to the app. The app aggregates data across the
   site's Workers through `mdkClient`.
6. **MCP**: the `mcp` role started the standalone MCP process on `:3101`, serving both tool sources — the hand-authored
   agent-contract tool set and the site app's own routes, derived from the same route table the Gateway forwards.
7. **Network**: every component ran as its own PM2-supervised OS process. The Kernel discovered the Workers through a shared local
   directory rather than a DHT topic, and the Gateway and MCP server found the Kernel through its well-known key file. Every
   process that speaks HRPC still joined a HyperDHT, through the example's [private bootstrap on loopback][mvp-site-dht] (the
   `dht-bootstrap` process), so the running site needed no outbound network access. The [local and air-gapped profile][private-dht]
   covers the same choice for a site of your own: one machine, an isolated LAN, or the public HyperDHT.

## Cleanup

Stop the site with `npm run stop:pm2`, as in the last step.

State persists in `.site-data/`: the Kernel's identity and store, Worker seeds, and the device registry. On every start the
Kernel also writes its public key to `~/.mdk/.kernel-key`, a file that local clients read. It holds no secret, a
[reset][mvp-site-reset] leaves it, and the next start overwrites it; see [how to pass the Kernel key across hosts][security-kernel-key].
To apply a change to `config/devices.json`, restart the site (`npm run stop:pm2`, then `npm start`). The miner and SATEC
powermeter Workers rebuild their device lists from the file on every start.

## Next steps

- [Troubleshoot the example][mvp-site-troubleshooting]: fix a failed boot, a port clash, or stale PM2 processes
- [Configure devices][mvp-site-devices]: register real hardware instead of mocks
- [Build a minimal single-page dashboard][build-a-dashboard]: the same shape, built from an empty directory around one Worker and one route
- [Add custom plugins to the Gateway HTTP API][apps]: serve your own data
- [Read the demo apps][demo-apps]: smaller apps than the site's own, each in its own repository
- [Build a third-party Worker][build-a-worker]: integrate your own hardware
- [Deploy supervised services][all-workers]: run the same PM2-supervised model as a production deployment
- [Connect the operator agent][agent-guides]: go beyond querying the site's MCP tools by hand, with an agent that calls the same
  tools and gates writes behind human approval

## Links

[npm-version]: ../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->

[terminology]: ../reference/glossary.md
<!-- docs@tether.io: terminology → reference/glossary -->

[mvp-site-example]: ../../examples/mvp-site/README.md
<!-- docs@tether.io: mvp-site-example → https://github.com/tetherto/mdk/tree/v1.0.0/examples/mvp-site -->

[mvp-site-devices]: ../../examples/mvp-site/README.md#configure-devices
<!-- docs@tether.io: mvp-site-devices → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#configure-devices -->

[mvp-site-ui]: ../../examples/mvp-site/README.md#ui-pages
<!-- docs@tether.io: mvp-site-ui → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#ui-pages -->

[mvp-site-pool-config]: ../../examples/mvp-site/README.md#pool-config-emcd-spiderpool-and-foundry
<!-- docs@tether.io: mvp-site-pool-config → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#pool-config-emcd-spiderpool-and-foundry -->

[mvp-site-reset]: ../../examples/mvp-site/README.md#reset-state
<!-- docs@tether.io: mvp-site-reset → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#reset-state -->

[security-kernel-key]: ../guides/security/index.md#step-2-admit-the-gateway-to-kernel
<!-- docs@tether.io: security-kernel-key → guides/security#step-2-admit-the-gateway-to-kernel -->

[mvp-site-stale-pm2]: ../../examples/mvp-site/README.md#stale-pm2-processes-after-system-crash
<!-- docs@tether.io: mvp-site-stale-pm2 → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#stale-pm2-processes-after-system-crash -->

[mvp-site-troubleshooting]: ../../examples/mvp-site/README.md#troubleshooting
<!-- docs@tether.io: mvp-site-troubleshooting → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#troubleshooting -->

[mcp-allowlist]: ../guides/security/index.md#step-2-admit-the-gateway-to-kernel
<!-- docs@tether.io: mcp-allowlist → guides/security#step-2-admit-the-gateway-to-kernel -->

[all-workers]: ../guides/deployment/run-all-workers-site.md
<!-- docs@tether.io: all-workers → guides/deployment/run-all-workers-site -->

[mvp-site-dht]: ../../examples/mvp-site/README.md#private-hyperdht-bootstrap
<!-- docs@tether.io: mvp-site-dht → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#private-hyperdht-bootstrap -->

[private-dht]: ../guides/deployment/private-dht.md
<!-- docs@tether.io: private-dht → guides/deployment/private-dht -->

[apps]: ../guides/gateway/apps.md
<!-- docs@tether.io: apps → guides/gateway/apps -->

[demo-apps]: ../reference/apps/supported-apps.md#availability
<!-- docs@tether.io: demo-apps → reference/apps/supported-apps#availability -->

[build-a-worker]: ../guides/workers/build-a-worker.md
<!-- docs@tether.io: build-a-worker → guides/workers/build-a-worker -->

[build-a-dashboard]: build-a-dashboard.md
<!-- docs@tether.io: build-a-dashboard → tutorials/build-a-dashboard -->

[agent-guides]: ../guides/agent/index.md
<!-- docs@tether.io: agent-guides → guides/agent -->

[mcp-tool-exposure]: ../../backend/core/mcp/README.md#tool-exposure
<!-- docs@tether.io: mcp-tool-exposure → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mcp/README.md#tool-exposure -->

[mvp-site-users]: ../../examples/mvp-site/README.md#users-and-permissions
<!-- docs@tether.io: mvp-site-users → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#users-and-permissions -->

[mvp-site-remote]: ../../examples/mvp-site/README.md#open-the-ui-from-another-machine
<!-- docs@tether.io: mvp-site-remote → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md#open-the-ui-from-another-machine -->

[backend-core]: ../../backend/core/README.md
<!-- docs@tether.io: backend-core → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/README.md -->

[mvp-site-start]: ../../examples/mvp-site/start.js
<!-- docs@tether.io: mvp-site-start → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/start.js -->

[security]: ../guides/security/index.md
<!-- docs@tether.io: security → guides/security -->

[mvp-site-deploy-config]: ../../examples/mvp-site/config/site.deploy.json.example
<!-- docs@tether.io: mvp-site-deploy-config → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/config/site.deploy.json.example -->

[mvp-site-devices-config]: ../../examples/mvp-site/config/devices.json.example
<!-- docs@tether.io: mvp-site-devices-config → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/config/devices.json.example -->

[mvp-site-mcp-json]: ../../examples/mvp-site/.mcp.json.example
<!-- docs@tether.io: mvp-site-mcp-json → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/.mcp.json.example -->

[mvp-site-mcp-plugin]: ../../examples/mvp-site/backend/mcp-plugins/site/mcp-plugin.json
<!-- docs@tether.io: mvp-site-mcp-plugin → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/mcp-plugins/site/mcp-plugin.json -->

[mvp-site-pool-adapter]: ../../examples/mvp-site/backend/pool-adapter.js
<!-- docs@tether.io: mvp-site-pool-adapter → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/pool-adapter.js -->

[mvp-site-app-routes]: ../../examples/mvp-site/backend/gateway-plugins/site/mdk-plugin.json
<!-- docs@tether.io: mvp-site-app-routes → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/gateway-plugins/site/mdk-plugin.json -->

[mvp-site-http-api]: ../../examples/mvp-site/backend/gateway-plugins/site/docs/http-api.md
<!-- docs@tether.io: mvp-site-http-api → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/gateway-plugins/site/docs/http-api.md -->

[mvp-site-satec-adapter]: ../../examples/mvp-site/backend/satec-adapter.js
<!-- docs@tether.io: mvp-site-satec-adapter → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/satec-adapter.js -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->
