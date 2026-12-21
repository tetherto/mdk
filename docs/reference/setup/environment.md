---
title: Environment requirements
description: The Node.js, npm, Git, and network baseline every MDK guide assumes, which Node.js line is supported, why npm stays below 12, and the environment variables MDK reads
docs@tether_slug: reference/setup/environment
lastReviewedAt: "1.0.0"
---

## Overview

Every guide and tutorial in this repo assumes the same baseline; this page explains Node.js support and the npm ceiling and lists the
[environment variables](#environment-variables) MDK packages read. The [core SDK README][mdk-readme] covers Worker admission in
depth, and the [hosted-site settings table][hosted-site] maps each setting a managed site touches to its spec field and boot option.

## Requirements

- [Node.js][node] >=24: [24 is supported, and newer lines are compatible](#nodejs-support)
- npm 11 (< 12), declared as `engines.npm` in the [CLI's `package.json`][cli-manifest]
- Git (latest stable version)
- Outbound UDP to the HyperDHT bootstrap nodes, the [public set on port `49737`][hosted-site-ports] by default or your own private
  list, because [HRPC runs over HyperDHT in every deployment shape, even on one host][hrpc-same-host]. A network that blocks this
  traffic [can hang or fail before printing anything][network-checks].

> [!IMPORTANT]
> Across hosts (the [DHT discovery shape][cross-host]), the backend hosts also need [hole-punched UDP][hyperdht] to each other, as the
> [hosted-site port table][hosted-site-ports] lays out.

Check the installed npm version with `npm --version`, or run [`mdk status`][mdk-status]: it flags an npm outside `engines.npm`,
prints the install command that fixes it and exits `4`.

## Environment variables

Most of these matter when you run MDK processes yourself rather than through `mdk run`: the services
[`startServices()`][mdk-readme-services] generates for PM2, the agent outside the CLI, or a UI built on the MDK packages.

### Service processes

`backend/core/mdk/worker.js` is the one entry point the generated PM2 config runs, once per service. `startServices()`
writes these variables into that config; set them yourself only when you start `worker.js` by hand.

| Variable | Read by | Default | Purpose |
| --- | --- | --- | --- |
| `SERVICE` | `worker.js` | Required | The service this process runs: `gateway`, `worker` or `dht-bootstrap` |
| `MDK_ENV` | `SERVICE=gateway` | `development` | Passed to the Gateway as `--env`: it prefers `config/<env>.<name>.json` over `config/<name>.json`, and reads the `<env>` section of a config file that has one |
| `PORT` | `SERVICE=gateway` | `3000` | Gateway HTTP port |
| `MDK_GATEWAY_ROOT` | `SERVICE=gateway` | `mdk/gateway` under the working directory | The Gateway's site-local root: its config, copied from the package's examples, and its working directory. `startServices()` doesn't set it |
| `MDK_REPO_ROOT` | `SERVICE=worker` | Required | The folder the Worker creates its `tmp` config tree in. Any writable folder: the Worker loads from where `@tetherto/mdk-core` is installed, not from here |
| `WORKER` | `SERVICE=worker` | Required | The Worker package to boot, by name: `@tetherto/mdk-worker-avalon`, or a vendor package such as `whatsminer-mdk-worker`. Its `mdk-contract.json` decides how it boots |
| `TYPE` | `SERVICE=worker` | Required, except for a `minerpool` Worker | The device model: a key of the contract's `boot.models`, or one of its `metadata.modelsSupported` (case-insensitive, `_` and `-` alike) |
| `RACK` | `SERVICE=worker` | Required | Rack name, the last part of the Worker id |
| `MDK_WORKER_ROOT` | `SERVICE=worker` | `data/<RACK>` under the working directory | State root; the Worker's store is `<root>/workers/<workerId>/store` |
| `MDK_WORKER_ALLOWED_KEYS` | `SERVICE=worker` | None | Comma-separated hex public keys the Worker admits, on top of the Kernel key in the default trusted-keys directory |
| `MDK_WORKER_DEVICES` | `SERVICE=worker` | None | Non-empty JSON array of `{ id, opts, metadata? }`, the `mdk.yaml` `devices` shape; `info` still works, with a deprecation warning. Every Worker needs it or `MDK_WORKER_DEVICES_FILE`, and exits with `ERR_MDK_WORKER_DEVICES_REQUIRED` without one |
| `MDK_WORKER_DEVICES_FILE` | `SERVICE=worker` | None | JSON file holding that array, or `{ "devices": [...] }`; read when `MDK_WORKER_DEVICES` is unset. `startServices()` sets it from `services[].devices` |
| `MDK_WORKER_ENV` | `SERVICE=worker` | None | JSON object of Worker env, such as `{ "F2POOL_API_SECRET": "..." }` |
| `MDK_WORKER_ENV_FILE` | `SERVICE=worker` | None | JSON file holding that object; read when `MDK_WORKER_ENV` is unset. `startServices()` sets it from `services[].env` |
| `MDK_WORKER_METADATA_SCHEMA` | `SERVICE=worker` | None | JSON object, the `mdk.yaml` `config.metadata` shape: the fields each device's `metadata` may carry, checked at start. `startServices()` doesn't set it |
| `MDK_WORKER_ALLOW_ALL` | `SERVICE=worker` | Unset | `1` or `true` admits every peer with no policy check; for throwaway local experiments only |
| `MDK_DHT_BOOTSTRAP` | `SERVICE=gateway`, `SERVICE=worker` | The public HyperDHT bootstrap set | Comma-separated `host:port` list of [private bootstrap][private-dht] nodes |
| `MDK_DHT_HOST` | Every service | Every interface; `127.0.0.1` for `SERVICE=dht-bootstrap` | IP address the process's DHT nodes bind; for `dht-bootstrap`, also the address it advertises |
| `MDK_DHT_PORT` | `SERVICE=dht-bootstrap` | `31737` | UDP port of the private bootstrap |
| `MDK_DHT_NODES` | `SERVICE=dht-bootstrap` | `2` | Persistent DHT nodes started beside the bootstrap |

### Agent

| Variable | Read by | Default | Purpose |
| --- | --- | --- | --- |
| `MDK_AGENT_API_KEY` | `mdk-agent` | None | API key for a hosted model endpoint. `--provider openai` reads `OPENAI_API_KEY` before it; `--api-key` is the fallback. With `--mode external`, `qvac` sends it to the QVAC server, which needs one only when it's shared beyond loopback. See [talking to a hosted model][agent-hosted] |
| `MDK_AGENT_MCP_TOKEN` | `mdk-agent` | None | A fixed [MCP access token][agent-mcp-signin], read before `--mcp-token`. The agent refuses to start when it's set together with `--mcp-credential`, and ignores it without `--mcp-url`. |
| `MDK_EVAL_DIR` | `mdk-agent`, `eval/analyse.mjs` | The package's `eval/` directory in a source checkout; `$XDG_DATA_HOME/mdk-agent/eval` (default `~/.local/share/mdk-agent/eval`) for an installed package, which is never written into | Where the eval ledger and run files are written and read |
| `MDK_NODE` | The agent's `run.sh` | `/usr/bin/node` | Node.js binary `run.sh` starts the agent with |

### UI

| Variable | Read by | Default | Purpose |
| --- | --- | --- | --- |
| `MDK_API_URL` | `@tetherto/mdk-ui-foundation`, on `process.env` | `http://localhost:3000` | Gateway base URL when `MdkProvider` gets no `apiBaseUrl`. `apiBaseUrl=""` keeps every request same-origin and skips it |
| `VITE_MDK_API_URL` | **your app**, via `import.meta.env` | None | The same value for a browser bundle, which has no `process.env`. Your app reads it and passes it as `apiBaseUrl` — see below |

`API_BASE_URL` and `VITE_API_BASE_URL` are deprecated as `MDK-DEP-0002`, and the [deprecations register][deprecations-register]
records when they can be removed. Until then, `API_BASE_URL` is still read after `MDK_API_URL`, with a deprecation warning;
`VITE_API_BASE_URL` is the former name of `VITE_MDK_API_URL` at whatever layer reads it.

`VITE_MDK_API_URL` takes effect only if your app reads it and forwards the value:

```tsx
<MdkProvider apiBaseUrl={import.meta.env.VITE_MDK_API_URL}>…</MdkProvider>
```

Not because a bundler couldn't reach into the package — Vite substitutes `import.meta.env.VITE_*` inside dependency
code too, in dev and in a build. It is that `@tetherto/mdk-ui-foundation` ships one `dist/` for every consumer, and
outside a bundler `import.meta.env` is `undefined`, so a bare read is a `TypeError` that takes the module down.
Plain Node is a supported consumer (the [headless guide](../../guides/ui/use-ui-foundation-headlessly.md) is built
on it), and nothing says the bundler is Vite. The package reads `process.env` instead, which is absent without
throwing, and the app forwards whatever its own build gave it.

`mdk-ui-shell-template` does this in one place, `src/constants/env.ts`, and defaults to `''` (relative URLs, through
the dev proxy) rather than to `http://localhost:3000`.

A dashboard from `mdk create dashboard` reads its own `VITE_*` settings from its `.env`, such as the Gateway and sign-in
URLs. The [shell template's `.env.example`][shell-env] lists them.

### Variables in `mdk.yaml`

A string in `spec.workers[].env`, `spec.workers[].config`, `spec.gateway.config`, or `spec.apps[].config` can name a variable as
`${NAME}`. The CLI replaces it from its own environment first, then from the project's `.env`. Write `$${NAME}` for the literal text
`${NAME}`, such as a pattern a plugin expands itself.

When neither sets the variable, the CLI refuses to load `mdk.yaml`, with an error naming the variable and its path, such as
`spec.workers[0].config.devices[0].opts.password`. Left as text, `${NAME}` would reach a device or a plugin as a guessable password or
client secret.

`mdk onboard` keeps a plugin's secret answers out of `mdk.yaml` this way: it writes each to `.env` as `MDK_<PLUGIN>_<KEY>`, such as
`MDK_AUTH_GOOGLE_CLIENTSECRET`, and puts the `${...}` reference in `mdk.yaml`.

### Write a value in `.env`

`.env` sits in the project root, with one `NAME='value'` line per variable. A variable set in the environment
the CLI runs in wins over the same name in `.env`. Only the `mdk` CLI reads `.env`: a script you start with `node` loads it
with `node --env-file=.env <script>`, or reads the variable once you export it.

Quote every value. Without quotes, `.env` drops everything from a `#` onward, so `ab#cd` arrives as `ab`. Single quotes keep every
other character as written. A value that contains a single quote goes in backticks instead (`` `it's#1` ``), and one that contains
both goes in double quotes, where `\n` becomes a line break. `mdk onboard` writes its own answers the same way.

> [!WARNING]
> `.env` is a credential file: keep it in `.gitignore`, where `mdk onboard` lists it, and readable by you alone with
> `chmod 600 .env`. A `.env` that `mdk onboard` writes already is. In production, use a [secret manager][security-secrets].

### Set by the CLI

The CLI passes these to its own child processes. You don't set them.

| Variable | Set for |
| --- | --- |
| `MDK_DASHBOARD_APPS` | The dashboard dev server `mdk run dashboard` starts: a JSON array of the installed apps whose UIs it loads |
| `MDK_APP_RUNTIME_OPTIONS` | Each app's runtime process: the app's resolved options, config included, as JSON |
| `MDK_UI_ENTRY`, `MDK_UI_ID`, `MDK_UI_IMPORTS` | The child process that checks an app's UI module against its contract |

### Examples and tooling

| Variable | Read by | Default | Purpose |
| --- | --- | --- | --- |
| `MDK_UI_PORT` | `examples/mvp-site` UI dev server | `3040` | Port of the example's UI dev server |
| `MDK_DASHBOARD_TEMPLATE_DIR` | `mdk create dashboard` outside the MDK repo | The template on GitHub at `v<CLI version>` | Local `mdk-ui-shell-template` directory copied instead; CI sets it to test a CLI version whose tag is not published yet |
| `MDK_WORKER_BASE` | The `mdk-worker` skill's `worker-smoke.mjs` | The Worker's `@tetherto/mdk-worker` dependency, then a monorepo checkout | `mdk-worker` package directory the smoke test loads from |

## Node.js support

MDK supports Node.js 24, the version it is built and tested on (`.nvmrc`). The backend packages and the CLI declare
`engines.node` as `>=24`, so a newer line such as Node.js 26 is compatible: MDK installs, and [`mdk status`][mdk-status] passes,
without a warning.

Before each release, MDK is also tested on the current Node.js LTS line, and any issue found there is listed below. An issue that
appears only on a line newer than 24 is not fixed; run Node.js 24 to avoid it.

### Known issues on newer lines

None recorded.

## Why npm stays below 12

npm 12 disables fetching git-based dependencies by default and fails with `EALLOWGIT`:

```text
npm error code EALLOWGIT
npm error Fetching packages of type "git" have been disabled
```

[`examples/mvp-site`][mvp-site] takes several third-party Workers as git dependencies, each pinned to a commit in a
vendor-controlled repository. Its [`package.json`][mvp-site-manifest] carries the current set.

On npm 12, `npm install` fails on the first of these before it reaches anything else. The ceiling lifts only once every
one of them resolves from the registry, so it is not a single pending fix. When it does, widening `engines.npm` is the only change.

If `npm --version` already reports 12 or higher, repin with:

```bash
npm install -g npm@11
```

## Links

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[mvp-site]: ../../../examples/mvp-site/README.md
<!-- docs@tether.io: no parity link -->

[cli-manifest]: ../../../packages/cli/package.json
<!-- docs@tether.io: cli-manifest → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/package.json -->

[mdk-status]: ../command-line/cli.md#mdk-status
<!-- docs@tether.io: mdk-status → reference/command-line/cli#mdk-status -->

[mvp-site-manifest]: ../../../examples/mvp-site/package.json
<!-- docs@tether.io: mvp-site-manifest → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/package.json -->

[mdk-readme]: ../../../backend/core/mdk/README.md#trust-and-admission
<!-- docs@tether.io: mdk-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/README.md#trust-and-admission -->

[mdk-readme-services]: ../../../backend/core/mdk/README.md#generated-stacks
<!-- docs@tether.io: mdk-readme-services → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/README.md#generated-stacks -->

[private-dht]: ../../guides/deployment/private-dht.md
<!-- docs@tether.io: private-dht → guides/deployment/private-dht -->

[agent-hosted]: ../../../backend/core/agent/README.md#talking-to-a-hosted-model
<!-- docs@tether.io: agent-hosted → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/agent/README.md#talking-to-a-hosted-model -->

[agent-mcp-signin]: ../../../backend/core/agent/README.md#sign-in-to-an-mcp-server-that-checks-agents
<!-- docs@tether.io: agent-mcp-signin → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/agent/README.md#sign-in-to-an-mcp-server-that-checks-agents -->

[hosted-site]: ../../guides/deployment/hosted-site.md#gateway-and-kernel-settings
<!-- docs@tether.io: hosted-site → guides/deployment/hosted-site#gateway-and-kernel-settings -->

[hosted-site-ports]: ../../guides/deployment/hosted-site.md#networks-and-ports
<!-- docs@tether.io: hosted-site-ports → guides/deployment/hosted-site#networks-and-ports -->

[hrpc-same-host]: ../glossary.md#hrpc-on-the-same-host
<!-- docs@tether.io: hrpc-same-host → reference/glossary#hrpc-on-the-same-host -->

[hyperdht]: https://github.com/holepunchto/hyperdht
<!-- docs@tether.io: external link — preserve URL -->

[cross-host]: ../../concepts/deployment-topologies.md#microservices
<!-- docs@tether.io: cross-host → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/deployment-topologies.md#microservices -->

[network-checks]: ../../guides/miners/troubleshooting.md#network-checks
<!-- docs@tether.io: network-checks → guides/miners/troubleshooting#network-checks -->

[security-secrets]: ../../guides/security/index.md#step-8-handle-secrets-stores-and-day-two-operations
<!-- docs@tether.io: security-secrets → guides/security#step-8-handle-secrets-stores-and-day-two-operations -->

[deprecations-register]: ../releases.md#deprecations-register
<!-- docs@tether.io: deprecations-register → reference/releases#deprecations-register -->

[shell-env]: ../../../examples/mdk-ui-shell-template/.env.example
<!-- docs@tether.io: shell-env → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mdk-ui-shell-template/.env.example -->
