---
title: Run the agent as a standalone CLI
description: Boot the MVP site example's demo fleet, start a local model, and talk to the operator agent from the terminal
docs@tether_slug: guides/agent/run-standalone
lastReviewedAt: "0.15.0"
---

## TL;DR

> Run the agent from `backend/core/agent` in your MDK checkout. Runtime: the demo fleet of the MVP site example, MDK's example mining site in
> `examples/mvp-site`, under PM2 and the agent CLI on the host. The agent starts the QVAC model itself, from `@qvac/cli` installed in the clone, or
> uses a `qvac serve` you run.

- `node bin/mdk-agent.js` runs the agent against the model and the fleet's MCP server

## Overview

[`@tetherto/mdk-agent`][agent-core-readme] runs as a small library and CLI for local development,
talking to a local model and an MCP tool server directly, with no Gateway in front of it.

This is one of [two ways to run the agent][agent-guides-index].

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- GPU:
  - **macOS:** Metal. A missing GPU backend falls back to CPU (slower but functional).
  - **Linux:** Requires **Vulkan 1.4+**. With the Vulkan loader installed (`libvulkan1` on Debian and Ubuntu), a missing GPU backend falls back to CPU. Without the loader, the model worker fails to start with `RPC initialization timed out after 30000ms`, even though `qvac doctor` passes.
  - **Windows:** Requires **Vulkan 1.4+** even for CPU inference, and fails outright if it is missing or older
  - Verify with `vulkaninfo --summary` before running
- The MDK repository cloned, with dependencies installed by a single `npm install` at its root, not one run inside the
  package ([the agent's prerequisites][agent-prereqs] explain why):

  ```bash
  git clone https://github.com/tetherto/mdk.git
  cd mdk
  npm install
  ```
- Language model: [QVAC](https://qvac.tether.io/), which the agent starts itself, or a QVAC server you run
- For the optional MVP site example: PM2 installed globally (`npm install -g pm2`, once per machine)

<Steps>

<Step>

### Optional: Start the MVP site example

If you already have an MCP tool server, skip this and point the agent at its URL when you
[start the agent](#start-the-agent-and-ask).

Navigate to `examples/mvp-site` in your `mdk` clone and boot the [MVP site example][mvp-site-example]. It brings up a
simulated fleet (miners, a powermeter, pools) under PM2 and exposes the MDK tools over MCP on port `3101`:

```bash
cd <path-to>/mdk/examples/mvp-site
npm run setup         # first time only. NOT npm install: examples/mvp-site is a root workspace member,
                      # and this also builds the UI toolkit and installs its own nested ui/ app.
                      # It starts by writing config/devices.json and config/site.deploy.json
npm start             # kernel + workers + gateway + MCP server on :3101, under PM2
```

`npm start` returns once PM2 has the processes; PM2 keeps them running in the background. Check them with `pm2 list`,
and stop the fleet with `npm run stop:pm2` when you're done.

</Step>

<Step>

### Install the QVAC runtime

The agent starts the model itself (managed mode), so it needs the QVAC CLI where it can find it. Already have a QVAC
server running elsewhere? Skip this step, then add `--base-url <its-url>` when you [start the agent](#start-the-agent-and-ask).

#### A Let the agent start the model

From the root of your `mdk` clone, install `@qvac/cli` at the version the agent's [`package.json`][agent-package] names:

```bash
cd <path-to>/mdk
npm i --no-save @qvac/cli@"$(node -p "require('./backend/core/agent/package.json').peerDependencies['@qvac/cli']")"
```

`--no-save` leaves `package.json` and `package-lock.json` alone, which CI gates on. A later root `npm install` removes
the CLI again, so run this once more after one.

The first start downloads the model (~2.5 GB) before the agent answers. Later starts load it from `~/.qvac/models`, and
a model the agent started keeps running for 5 minutes after the CLI exits, so a restart within that window reuses it.

#### B Run your own model server

Run `qvac serve` yourself when the model lives on another machine, such as a shared GPU box, or to watch its logs. QVAC
installs into a separate directory, with the [`qvac.config.json`][qvac-config] model definition copied next to it:

```bash
mkdir -p ~/qvac-runtime && cd ~/qvac-runtime && npm init -y   # on macOS/Linux
# On Windows (PowerShell): md ~/qvac-runtime; cd ~/qvac-runtime; npm init -y
npm i @qvac/cli@"$(node -p "require('<path-to>/mdk/backend/core/agent/package.json').peerDependencies['@qvac/cli']")"
cp <path-to>/mdk/backend/core/agent/qvac-runtime/qvac.config.json .
# --config pins the model: Qwen3-4B, 4-bit quantized, 16k context
npx qvac serve --openai \
  --config qvac.config.json \
  --port 11500 --verbose --no-cancel-load-on-disconnect       # --verbose: download and load steps; wait until listening on 11500
```

> [!IMPORTANT]
> `--no-cancel-load-on-disconnect` stops a lazily loaded model's first request from failing with a `503` that isn't
> really about a disconnect. On a shared machine, `qvac serve` listens beyond loopback only with `--host` and
> `--api-key`, plus `--allowed-host` when clients reach it by hostname; the agent sends the key from `MDK_AGENT_API_KEY`.

> [!TIP]
> **Optional: Free disk space**
> `@qvac/cli` bundles native binaries for multiple operating systems and architectures. If disk space is tight, remove the platforms you do not need:
>
> - **macOS:**
>   ```bash
>   rm -rf node_modules/@qvac/*/prebuilds/{win32,linux,android,ios}*
>   ```
> - **Linux (x64):**
>   ```bash
>   rm -rf node_modules/@qvac/*/prebuilds/{win32,darwin,android,ios,linux-arm64}*
>   ```
> - **Linux (arm64):**
>   ```bash
>   rm -rf node_modules/@qvac/*/prebuilds/{win32,darwin,android,ios,linux-x64}*
>   ```
> - **Windows (PowerShell):**
>   ```powershell
>   Remove-Item "node_modules/@qvac/*/prebuilds/*" -Exclude "win32*" -Recurse -Force
>   ```
> *(Note: This is disk relief rather than a permanent fix. To restore the prebuilds, delete `node_modules` and run `npm install` again.)*

If this doesn't work first try, see [troubleshooting](#troubleshooting).

</Step>

<Step>

### Start the agent and ask

Navigate to `backend/core/agent` in your `mdk` clone and start the CLI, pointing it at the MCP tool server (the demo
fleet's is on port `3101`; if you skipped it, use your own server's URL in `--mcp-url`):

```bash
cd <path-to>/mdk/backend/core/agent
MDK_AGENT_MCP_TOKEN="$(cat <path-to>/mdk/examples/mvp-site/.site-data/mcp/token)" \
  node bin/mdk-agent.js --mcp-url http://127.0.0.1:3101/mcp
# with your own model server, add: --base-url http://127.0.0.1:11500/v1
```

At startup the CLI warns when the model would be slow: no GPU visible to Vulkan, a Vulkan older than 1.4, or a model
that generates slower than a GPU would.

> [!NOTE]
> The demo fleet's MCP tool server asks for a bearer token, made on its first start in `.site-data/mcp/token` under
> `examples/mvp-site`: the command above passes it for that one run, as `--mcp-token` would. Against your own server,
> drop the variable, or set it to that server's token. A stack's `mdk run mcp` checks every agent against `spec.rbac`: give
> the agent [its own service account][connect-over-mcp], then add `--mcp-credential <project>/.mdk/credentials/agents/<name>.json`
> and `--gateway-url` with the stack's Gateway, which the [agent's flags][agent-core-readme] cover.

You may now query the site in plain language, for example:

```text
you › how many miners are on the site?
  → tool   count_devices({"family":"miner","state":"all"})
  ← data   <untrusted-tool-output tool="count_devices"> { "summary": "10 miners.", "count": 10, … }
  ▌ 10 miners.

you › list the devices that are not ready
```

The demo fleet's MCP server serves read-only tools only, so the agent can't propose a write here. Against an MCP server
started with write tools allowed, the agent stops before each write and asks you to approve it.

REPL commands: `/about` (what this is) · `/tools` · `/info` · `/new` · `/exit`.

</Step>

</Steps>

## Troubleshooting

### The CLI exits with `Failed to start: connectMcp: <url> answered 401`

The MCP server checks agents against `spec.rbac`, and the agent sent no access token, or one it refused. Start the CLI with
`--mcp-credential` and `--gateway-url`, pointing at the credential `mdk sa add` wrote and the Gateway of the same stack, or
pass a token with `--mcp-token` or `MDK_AGENT_MCP_TOKEN`. Against the demo fleet, that token is in
`examples/mvp-site/.site-data/mcp/token`.

### The agent stops with `Managed mode requires the @qvac/cli package`

The agent found no `@qvac/cli` next to it. Install it as [option A](#a-let-the-agent-start-the-model) shows, or point
the agent at a server you run with `--base-url`.

### `npx qvac` fails with a 404

When inside `~/qvac-runtime`, `npx qvac` resolves from the local `./node_modules/.bin/qvac` binary. If run outside that directory, `npx` searches the npm registry for a package named `qvac` (which does not exist; the package is `@qvac/cli`), failing with a 404. Run `cd ~/qvac-runtime` first.

### The first request 503s with `model_load_failed`, blaming a disconnect that didn't happen

`serve.load.cancelOnDisconnect` defaults to `true`, which cancels a lazily loaded model's first
request. `--no-cancel-load-on-disconnect` fixes it. Models declared `preload: true` (like
`qwen3-4b` in `qvac.config.json`) never hit this, but the flag costs nothing.

### The first run looks stalled, or the server "never starts"

The first run fetches ~2.5 GB peer-to-peer. The log says `registry://s3/…`, but the transfer is
actually Hyperswarm (a DHT plus UDP hole-punching), and takes anywhere from a few minutes to ~25 minutes depending on the network. There's
no HTTP fallback, so a network that blocks UDP stalls it, and since `preload: true` means the port
doesn't open until the model is resident, a stalled download presents as a dead server, not a
failed fetch. Three things help:

1. Copy `qvac.config.json` and set `preload: false`. The port opens in ~5 s and a stalled fetch
   surfaces as a `503` on the first request instead of a server that looks dead. Switch back once
   `~/.qvac/models` holds the weights.
2. Always pass `--verbose`: it logs when the download starts and completes. There's no progress bar, so watch the size of
   `~/.qvac` to see that the download is moving.
3. Bypass the registry entirely: `serve.models` accepts an explicit `{ "src", "type" }` entry, and
   `*ModelSrc` fields accept URLs and filesystem paths, so a GGUF fetched by hand over HTTPS, or
   copied from a machine that already has one, works. This is the path for a locked-down site.

### Disk usage is larger than expected

Budget ~3 GB for the CLI, ~5 GB for the model (~2.5 GB of weights in `~/.qvac/models`, plus a second copy the registry
keeps in `~/.qvac/registry-corestore`), and up to 4 GiB of KV cache in `~/.qvac/kv-cache`, which the server caps.
Most of the CLI is native prebuilt binaries for other platforms and architectures, and
[deleting the foreign prebuilds](#b-run-your-own-model-server) reclaims that space safely.

### `npm start` exits with `ERR_DHT_PORT_IN_USE`

On its first run, `qvac serve` joins a DHT to download the model, on UDP port `49737` by default, and keeps the port after
the download completes. The demo fleet's private DHT bootstrap defaults to port `31737`, but a
[`config/site.deploy.json`](../../../examples/mvp-site/config/site.deploy.json.example) can set
`"dht": { "port": 49737 }`. With that file, when QVAC starts first, the fleet's `dht-bootstrap` process can't bind the port
and keeps restarting: `npm start` stops with `ERR_DHT_PORT_IN_USE`, or `pm2 list` shows the rest of the fleet online while
`dht-bootstrap` sits in `waiting restart` (or `errored`) with its restart count (`↺`) climbing, and every tool call fails.

To confirm, run `lsof -nP -iUDP:49737` (install `lsof` first if your system lacks it): a `bare` process holding the port is
QVAC's worker.

To fix it:

1. In `examples/mvp-site/config/site.deploy.json`, set `dht.port` to `31737`.
2. Restart the demo fleet from `examples/mvp-site`:

   ```bash
   npm run stop:pm2 && npm start
   ```

3. In the agent CLI, start a fresh conversation with `/new` and repeat your question.

### The fleet has fewer devices than expected

Each Worker seeds its device list once, into a persistent on-disk store, and only when that store
is empty. A later `npm start` reuses whatever's already there rather than reseeding from the current
`config/devices.json`, so a fleet from an earlier run (a different device list, or an interrupted
seed) sticks around. Run `npm run stop:pm2`, then clear `examples/mvp-site/.site-data` for a fresh fleet on the next start.

## Next steps

- [Look up a flag, the capability table, or a hosted-model setup][agent-core-readme]: the CLI's full reference
- [Deploy the agent behind the Gateway instead][gateway-deployment], for a chat API an operator UI can call

## Links

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[agent-core-readme]: ../../../backend/core/agent/README.md
<!-- docs@tether.io: agent-core-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/agent/README.md -->

[agent-prereqs]: ../../../backend/core/agent/README.md#prerequisites
<!-- docs@tether.io: agent-prereqs → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/agent/README.md#prerequisites -->

[connect-over-mcp]: connect-over-mcp.md
<!-- docs@tether.io: connect-over-mcp → guides/agent/connect-over-mcp -->

[agent-guides-index]: index.md
<!-- docs@tether.io: agent-guides-index → guides/agent -->

[gateway-deployment]: gateway-deployment.md
<!-- docs@tether.io: gateway-deployment → guides/agent/gateway-deployment -->

[mvp-site-example]: ../../../examples/mvp-site/README.md
<!-- docs@tether.io: mvp-site-example → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md -->

[agent-package]: ../../../backend/core/agent/package.json
<!-- docs@tether.io: agent-package → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/agent/package.json -->

[qvac-config]: ../../../backend/core/agent/qvac-runtime/qvac.config.json
<!-- docs@tether.io: qvac-config → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/agent/qvac-runtime/qvac.config.json -->
