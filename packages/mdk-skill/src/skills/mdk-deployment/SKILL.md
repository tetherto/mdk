---
name: mdk-deployment
description: >
  Deploy and run a working MDK stack from mdk.yaml. Use when the task mentions
  "deploy", "run the stack", "start the Kernel + Workers + Gateway",
  "register a plugin", "register an app", "mdk.yaml", or MDK environment configuration.
metadata:
  suite: mdk-developer-skill
  mdk_version: "{{MDK_VERSION}}"
license: Apache-2.0
---

# Deploy and run an MDK stack

In CLI-managed projects (this folder), the stack is declared in `mdk.yaml` and
started with `mdk run`. Boot order matters: **Kernel → Workers → apps → Gateway/UI**.

## Project shape

```text
<project>/
├── mdk.yaml                 # Stack spec (source of truth)
├── package.json             # private root manifest; links workers/<name> and apps/<name> by file: deps
├── workers/<name>/          # Worker Plugin packages (mdk create worker)
├── apps/<name>/             # apps: mdk-app.yaml + plugin/ route table (mdk create app)
├── apps/dashboard/          # UI shell (mdk create dashboard)
└── .mdk/                    # runtime state written by `mdk run` — gitignored, disposable
```

Workers and apps are linked from the root manifest by relative `file:`
dependencies: one root `npm install` links every component into the project's
`node_modules`, which is how `mdk run` resolves them. The dashboard is
deliberately **not** linked — it links the MDK UI packages by `file:` path and
installs on its own, so its React is never hoisted alongside those links.

## `mdk.yaml` essentials

The [stack file reference](../../../../../docs/reference/setup/mdk-yaml.md) shows the `mdk.yaml` the CLI generates for a
Worker and an app, with a note on each block under `spec` and the page that teaches it. A deployment merges
these keys into that file's existing `spec`; pasting the block below the file adds a second top-level `spec`, which the
CLI's YAML parser rejects (`Map keys must be unique`):

```yaml
spec:
  apps:
    - name: <app-name>                 # ^[a-z][a-z0-9-]*$; routes served under /apps/<app-name>
      package: <app-package-name>      # e.g. fleet-summary, or @org/name
      config: {}                       # overrides the mdk-app.yaml config defaults
      # mount: /                       # serve at the Gateway root (required for @tetherto/mdk-app-agent)
  mcp:
    port: 3947   # optional — defaults to gateway.port + 100
  workers:
    - name: <worker-name>
      package: ./workers/<worker-name>   # local path, or an installed npm name
      config:
        mock: true                         # or a mock module path inside the package, e.g. mock/cgi-server.js
        devices:
          - id: dev-0
            opts: { host: 127.0.0.1, port: 18080, serial: DEV-0 }
```

Both `mdk create worker <name>` and `mdk create app <name>` scaffold the
package **and** register it here automatically (Workers under
`spec.workers`, apps under `spec.apps`) — no manual
`package.json` linking step. `mdk create worker` also seeds a stack-unique mock port/device id
per Worker, so scaffolding several in one project never collides. A published
package goes through `mdk add app <npm-or-github-source>` / `mdk add worker <source>`,
which installs it, validates it, and only then adds the entry. If you add a
package by hand instead, mirror that: `npm install` at the project root, append the
entry yourself, then check it with `mdk validate app <name>` / `mdk validate worker <name>`.

`spec.gateway.plugins` is rejected by the CLI; move each entry to `spec.apps` with a `name`.

`mdk onboard` writes `spec.network.dht`, so its stack runs its own DHT bootstrap; do not add the block again. A
hand-written `mdk.yaml` without it joins the public HyperDHT. For an air-gapped site, or where outbound UDP is blocked
and no Worker registers (`ERR_WORKER_IDENTITY_UNAVAILABLE` or `ERR_CHANNEL_NOT_CONNECTED`), add `spec.network.dht`;
the [private DHT guide](../../../../../docs/guides/deployment/private-dht.md#b-mdk-run) gives the keys.

## Run commands

```bash
mdk run                     # whole stack from mdk.yaml: kernel + workers + one process per app + gateway
mdk run kernel
mdk run gateway
mdk run worker <name>       # e.g. mdk run worker demo-miner
mdk run app <name>          # one app runtime, in the foreground
mdk run dashboard [name]    # the scaffolded UI shell's dev server
mdk run mcp                 # standalone MCP server for AI agents (needs Kernel running first)
mdk run --detach            # the same, in the background under PM2 (npm install -g pm2); returns once it is up
mdk restart                 # pm2 restart a detached stack, same Workers and apps
mdk stop                    # stop the stack, detached or foreground, from any terminal
```

`mdk run` with no target boots everything together; that's not a spec setting,
just which command you type. Use the per-component targets and separate
terminals when debugging one tier. Gateway port is `spec.gateway.port`
(example: `3847`); curl an app at `http://127.0.0.1:<gateway-port>/apps/<app-name>/api/...`
(or at `/api/...` when its entry sets `mount: /`), carrying an access token. Each app runs in its own runtime process
and accepts calls only from the Gateway's key; the Gateway forwards each request to it.

Like the dashboard, `mcp` is never part of the default `all` target — always
start it explicitly, in its own terminal or with `mdk run mcp --detach`, after `mdk run kernel` (a standalone
`mdk run mcp` has no in-process Kernel handle to reuse). It reads `spec.apps` and exposes each
declared app's routes as agent-callable tools, over `spec.mcp.port` if set,
else `spec.gateway.port + 100`. Routes not marked `"safety": "read-only"` are withheld
unless it is started with `--allow-write`.

Every caller signs in to the Kernel as its own service account (the CLI as `mdk-cli`, the Gateway as
`mdk-gateway`, each app as `app:<name>`) and may do only what a `spec.rbac` binding grants it. An app's
`permissions` in `mdk-app.yaml` become its role (`mdk create app`, `mdk add app` and `mdk rbac init` write it;
the [`mdk-app-rbac`](../mdk-app-rbac/SKILL.md) skill derives it from the code). A `spec.rbac` under which nobody
may write the policy makes `mdk run` refuse to boot the Kernel: run `mdk rbac init` first.

Ctrl+C / SIGTERM stops components in reverse boot order (Gateway → apps → Workers →
Kernel) and always exits, even if a component's own shutdown hangs.

To keep the stack running without holding a terminal (an agent session, CI, a site), use `mdk run --detach`. It runs the
stack under PM2 as one process per project (`mdk-<stack>-<hash>`), exits `0` once the stack logs `Stack running.`, and
exits `1` with the end of the log when the boot fails, so there is nothing to poll. The log is `.mdk/logs/<process>.log`.
Stop it with `mdk stop` and restart it with `mdk restart`; never kill whatever process holds the Gateway port. `mdk stop`
stops a foreground `mdk run` from another terminal too (`SIGTERM` to the process holding its run lock), and returns once
the Gateway port is free. On Windows only a detached stack stops gracefully, so use `--detach` there. Without PM2,
`--detach` fails with `npm install -g pm2`.

### Verify

```bash
mdk status                              # environment + how it runs + Kernel/Gateway/worker health, exit code encodes it
mdk status --wait                       # check every second until healthy (default 120 s)
mdk status -o json | jq .health
```

No app route is open, so reaching one needs an access token (`401 ERR_AUTH_UNAUTHORIZED` without it) and a
`spec.rbac` rule (`403 ERR_AUTH_FORBIDDEN` without one); the Gateway reference lists
[every error an app route can answer](../../../../../backend/core/gateway/docs/http-api.md#errors-on-every-app-route).
`mdk user add <name> --admin` gives a first operator a rule to
sign in with, [smoke-checking a route](../mdk-app-routes/SKILL.md#6-smoke-check-the-route) has the calls, and
the [rule a route needs](../mdk-app-rbac/SKILL.md) is that skill's subject.

`mdk status` never starts, stops or repairs anything — it probes the Kernel
over HRPC and the Gateway over HTTP, reports declared-vs-registered Workers, and
counts an app as running while a live process holds its run lock. Its `Running` line (`stack.run` in `-o json`) says how
the stack runs: the PM2 process name, PID, uptime and restart count, or `foreground, PID <n>`; PM2 appears among the
environment checks, with its install command when missing.
Exit codes: `0` healthy, `4` precondition not met (bad Node, invalid
`mdk.yaml`, packages not installed), `5` stack not fully up.

UI: `mdk run dashboard` (or `cd apps/dashboard && npm run dev` directly) and
open the page route added by `mdk-ui-component`.

## Scaffolding helpers

| Need               | Command                                                |
| ------------------ | ------------------------------------------------------ |
| Guided `mdk.yaml`  | `mdk onboard`                                          |
| New Worker package | `mdk create worker <name>` → then `mdk-worker`         |
| New app            | `mdk create app <name>` (`mdk-create-app`) → then `mdk-app-routes` for its routes |
| Published app      | `mdk add app <npm-or-github-source>`                   |
| Remove an app      | `mdk stop`, then `mdk remove app <name>`               |
| New dashboard app  | `mdk create dashboard`                                 |

The `create` commands run `npm install` by default (`--no-install` to skip) and, for
Workers/apps, install at the project root so the new package links into the
project rather than getting its own nested `node_modules`.

## Boot-order invariant

1. Kernel listening.
2. Workers announce on the DHT topic, or attach directly when run in the same process.
3. One runtime process per app (each builds its own Kernel client).
4. Gateway reads each app's route table and forwards requests to its runtime; an app not up yet answers `503`.
5. UI last — it only talks to the Gateway.

Starting the UI or an app before the Worker is online yields empty arrays,
not necessarily HTTP errors — treat an empty `devices: []` in an app
response as a deployment signal, not a bug.

`mdk run` reports a Worker that does not register rather than printing its ready line, as
`! worker <name> not registered with the Kernel (<error>)`. A conflict names the binding to release
with `worker.terminate`; an unreachable Worker gets a DHT hint instead, printed once per run.

## Hand-off

| Next need                          | Skill                |
| ---------------------------------- | -------------------- |
| How many Workers / which host tier | `mdk-site-sizing`    |
| New device Worker                  | `mdk-worker`         |
| New app package                    | `mdk-create-app`     |
| New aggregation API                | `mdk-app-routes`     |
| New dashboard page                 | `mdk-ui-component`   |
