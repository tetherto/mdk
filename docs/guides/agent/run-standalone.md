---
title: Run the agent as a standalone CLI
description: Boot the demo fleet, serve a model, and talk to the operator agent from the terminal
docs@tether_slug: guides/agent/run-standalone
lastReviewedAt: "0.15.0"
---

## TL;DR

> Run the agent from `backend/core/agent` in your MDK checkout. Runtime: the demo fleet under PM2, with `qvac serve` and the
> agent CLI on the host. The QVAC CLI and its engines (about 6 GB) install in `~/qvac-runtime`.

- `node bin/mdk-agent.js` runs the agent against the served model and the fleet's MCP server

## Overview

[`@tetherto/mdk-agent`][agent-core-readme] runs as a small library and CLI for local development,
talking to a served model and an MCP tool server directly, with no Gateway in front of it.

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
- Language model: this guide uses [QVAC](https://qvac.tether.io/) serving an OpenAI-compatible API on port `11500`
- For the optional demo fleet: PM2 installed globally (`npm install -g pm2`, once per machine)

<Steps>

<Step>

### Optional: Start the demo fleet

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

### Serve the model with QVAC

The agent needs a language model listening locally. Already have a QVAC server running elsewhere?
Skip this step, then add `--base-url <its-url>` when you [start the agent](#start-the-agent-and-ask).

#### 2.1 Install the QVAC CLI

QVAC installs into a separate directory to keep the repository's dependencies and lockfile clean:

```bash
mkdir -p ~/qvac-runtime && cd ~/qvac-runtime && npm init -y   # on macOS/Linux
# On Windows (PowerShell): md ~/qvac-runtime; cd ~/qvac-runtime; npm init -y
npm i @qvac/cli@^0.12.0                                       # ~6 GB of prebuilt engines
```

<details>
<summary>Why install <code>@qvac/cli</code> outside this package?</summary>

`@qvac/cli` is an optional peer dependency because the agent only needs it to *serve* a model, not
to talk to one. Installing its ~6 GB into this tree perturbs a `package-lock.json` that CI
gates on. External mode never loads `@qvac/cli` at all, so a separate directory costs nothing and
keeps the lockfile clean.

</details>

> [!TIP]
> **Optional: Free ~2.5 to 4.4 GB of disk space**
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

#### 2.2 Copy the model configuration

Return to the root of your `mdk` clone, then copy the pre-configured model definition ([`qvac.config.json`][qvac-config])
into your runtime directory:

```bash
cd <path-to>/mdk
cp backend/core/agent/qvac-runtime/qvac.config.json ~/qvac-runtime/
```

#### 2.3 Start the model server

Confirm your host capabilities and start the server:

```bash
cd ~/qvac-runtime
npx qvac doctor                                               # confirms GPU backend and host capabilities
# --config pins the model: Qwen3-4B, 4-bit quantized, 16k context
npx qvac serve openai \
  --config qvac.config.json \
  --port 11500 --verbose --no-cancel-load-on-disconnect       # --verbose: download and load steps; wait until listening on 11500
```

> [!IMPORTANT]
> The port and flag above are not arbitrary: `11500` avoids Ollama's default `11434` (whichever
> starts second on a machine with both dies on `EADDRINUSE`), and `--no-cancel-load-on-disconnect`
> stops a lazily loaded model's first request from failing with a `503` that isn't really about a
> disconnect.

If this doesn't work first try, see [troubleshooting](#troubleshooting).

</Step>

<Step>

### Start the agent and ask

In another terminal, navigate to `backend/core/agent` in your `mdk` clone and start the CLI, pointing it at the model
(port `11500`) and the MCP tool server (the demo fleet's is on port `3101`; if you skipped it, use your own server's URL
in `--mcp-url`):

```bash
cd <path-to>/mdk/backend/core/agent
node bin/mdk-agent.js --model qwen3-4b --base-url http://127.0.0.1:11500/v1 --mcp-url http://127.0.0.1:3101/mcp
```

> [!NOTE]
> The demo fleet's MCP tool server checks no token. A stack's `mdk run mcp` checks every agent against `spec.rbac`: give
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
pass a token with `--mcp-token` or `MDK_AGENT_MCP_TOKEN`.

### `npx qvac` fails with a 404

When inside `~/qvac-runtime`, `npx qvac` resolves from the local `./node_modules/.bin/qvac` binary. If run outside that directory, `npx` searches the npm registry for a package named `qvac` (which does not exist; the package is `@qvac/cli`), failing with a 404. Run `cd ~/qvac-runtime` first.

### `qvac serve openai` dies with `EADDRINUSE`

`qvac serve openai` defaults to port `11434`, the same as Ollama's. Pass `--port 11500` (as the
command above does) if both run on this machine.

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

Budget ~6 GB for the CLI, ~5 GB for the model (~2.5 GB of weights in `~/.qvac/models`, plus a second copy the registry
keeps in `~/.qvac/registry-corestore`), and a KV cache in `~/.qvac/kv-cache` that grows over time.
Of the CLI's ~6 GB, ~4.6 GB consists of native prebuilt binaries across multiple platforms and architectures.
Deleting the foreign prebuilds reclaims ~2.5 to 4.4 GB safely. The commands are in the optional disk-space step of
[Install the QVAC CLI](#21-install-the-qvac-cli).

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
<!-- docs@tether.io: agent-core-readme → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/agent/README.md -->

[agent-prereqs]: ../../../backend/core/agent/README.md#prerequisites
<!-- docs@tether.io: agent-prereqs → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/agent/README.md#prerequisites -->

[connect-over-mcp]: connect-over-mcp.md
<!-- docs@tether.io: connect-over-mcp → guides/agent/connect-over-mcp -->

[agent-guides-index]: index.md
<!-- docs@tether.io: agent-guides-index → guides/agent -->

[gateway-deployment]: gateway-deployment.md
<!-- docs@tether.io: gateway-deployment → guides/agent/gateway-deployment -->

[mvp-site-example]: ../../../examples/mvp-site/README.md
<!-- docs@tether.io: mvp-site-example → https://github.com/tetherto/mdk/blob/v0.15.0/examples/mvp-site/README.md -->

[qvac-config]: ../../../backend/core/agent/qvac-runtime/qvac.config.json
<!-- docs@tether.io: qvac-config → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/agent/qvac-runtime/qvac.config.json -->
