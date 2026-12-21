# `@tetherto/mdk-cli`

The `mdk` command-line tool. Built with Commander.js and `@clack/prompts`; the implemented commands are:
`mdk onboard` (a guided wizard that detects the environment, asks the setup
questions and writes [`mdk.yaml`](../../docs/reference/setup/mdk-yaml.md)), `mdk create` (`worker`, `app`, `dashboard`
— each self-registering in the spec), `mdk add` (`app`, `worker` from npm or
GitHub), `mdk remove app` (undoes `mdk add app`), `mdk validate` (`app`, `worker`), `mdk run` (boots the stack from the
spec), `mdk stop` (stops it), `mdk restart` (restarts a stack run under PM2), `mdk status` (environment + component health) and `mdk skill add`
(installs the `@tetherto/mdk-skill` suite).

## Stack

- **Runtime:** Node.js [>= 24](../../docs/reference/setup/environment.md#nodejs-support), TypeScript, ESM
- **Framework:** [Commander.js](https://github.com/tj/commander.js) for the
command tree, parsing, and help; `[@clack/prompts](https://github.com/bombshell-dev/clack)`
for interactive wizard steps
- The `mdk` binary is exposed via the package.json `bin` field pointing at
`dist/index.js` (which carries a `#!/usr/bin/env node` shebang)

## Project layout

`mdk onboard` and `mdk create` emit one role-grouped layout, so a path in `mdk.yaml` says
what it is:

```text
mdk.yaml           the stack spec
package.json       private root manifest; links workers/ and apps/<name>/ by file: deps,
                   catalog Workers from the MDK repo by file: deps into ~/.mdk/src,
                   vendor-built Workers and catalog apps by github: deps
README.md          generated: layout + the run commands
workers/<name>/    worker plugins   (mdk create worker)
apps/<name>/       apps             (mdk create app)
apps/dashboard/    the UI dashboard (mdk create dashboard)
.mdk/              runtime state written by `mdk run` — gitignored, disposable
```

Workers and apps are linked from the root manifest by relative `file:`
dependencies because the runtime resolves them out of the project's
`node_modules` — so `mdk create worker` and `mdk create app` run `npm install` **at the
project root**, not in the package. The dashboard is deliberately not linked: it
links the MDK UI packages by `file:` path, and hoisting its React through the root
alongside those links invites a duplicate-React bug, so it installs in place.

`.mdk/` gives each component its own data root (`kernel/`, `gateway/`, `mcp/`,
`workers/<name>/`, `apps/<name>/`) plus the files components in other processes
find each other by: `kernel.key` (read by the Gateway, apps and the MCP server),
`keys/` (written by Workers, watched by the Kernel), `gateway.key` (the key app
runtimes accept), `trusted-keys/` (every caller's key, admitted by the Kernel
and Workers), `run/` (one lock per running Kernel, Worker and app) and
`network.json` (the DHT settings the Kernel process resolved, for a component you host yourself). Delete
the whole directory to reset a stack.

## Develop

Install once from the repo root (this links `@tetherto/mdk-skill` into the CLI), then work from this package:

```bash
npm install --prefix ../..    # from packages/cli: root workspace install, links workspace deps
npm run dev -- --help         # run from source via tsx
npm run build                 # compile to dist/
node dist/index.js --help     # run the built CLI
```

Link it as a global `mdk` for local testing:

```bash
npm run build && npm link
mdk --help
# when done: npm rm -g @tetherto/mdk-cli
```

Run the tests:

```bash
npm test                      # unit tests, no network (coverage gate: npm run test:coverage)
npm run test:e2e:stack        # ~1 min, needs network: scaffolds a worker and an app, runs the whole
                              # stack, then checks it over HTTP, with `mdk status` and against the
                              # app runtime's key allow-list
npm run test:e2e:scaffold     # ~2 min, needs network and a built ui/ (npm --prefix ../../ui run build):
                              # scaffolds a worker, an app with its starter UI and the dashboard,
                              # builds the UIs, serves the app's UI with `mdk run dashboard` and calls
                              # the running stack through the dashboard's Gateway proxy
npm run test:e2e              # both
```

## Try it out

Run the implemented commands against a throwaway project so nothing pollutes the
repo. From this package after `npm run build`:

```bash
mkdir -p /tmp/mdk-try && cd /tmp/mdk-try
CLI=/path/to/mdk/packages/cli/dist/index.js

# Install the MDK Developer Skill (via the @tetherto/mdk-skill entry point)
node "$CLI" skill add --client all --dir .
ls .cursor/skills .claude/skills   # mdk, mdk-app-rbac, mdk-app-routes, mdk-app-security, mdk-create-app, mdk-deployment,
                                   # mdk-publish-security, mdk-site-sizing, mdk-ui-component, mdk-validation-suite,
                                   # mdk-worker, mdk-worker-security

# Scaffold the MDK UI shell into apps/my-dashboard. Pass a name here: with no name, create reads
# the stack name from mdk.yaml, which only `onboard` (below) writes. It runs npm install: add
# --no-install to skip it, or set NPM="sfw npm" (any wrapper) to run it through a wrapper
node "$CLI" create dashboard my-dashboard --dir .
ls apps/my-dashboard               # src/, vite.config.ts, package.json, ...
```

The onboarding wizard is interactive only: it takes no flags and needs a real terminal (TTY), so run it directly (not
piped). CI, scripts, and coding agents set a project up without it, as the
[`mdk onboard` reference](../../docs/reference/command-line/cli.md#mdk-onboard) describes. It writes `mdk.yaml`, the root `package.json`, `.gitignore` and a project
`README.md`, optionally installs the skill + scaffolds the UI shell, and prints
the run commands. Answers to `secret` plugin-setup questions are not written to `mdk.yaml`
(which you commit): the spec gets a `${MDK_<PLUGIN>_<KEY>}` placeholder and the value goes to
the project's gitignored, owner-only `.env`. The CLI
[resolves these placeholders](../../docs/reference/setup/environment.md#variables-in-mdkyaml) whenever it
loads `mdk.yaml`. Run the wizard:

```bash
cd /tmp/mdk-try && node "$CLI" onboard
```

Dev mode works the same without building — run from `packages/cli`:

```bash
npm run dev -- skill add --client cursor --dir /tmp/mdk-try
npm run dev -- create dashboard my-dashboard --dir /tmp/mdk-try
npm run dev -- onboard
```

### Run the stack

`mdk run` boots the components declared in `mdk.yaml` against project-local state
under `.mdk/`. With no target, it boots the Kernel, every Worker, every app
(see [Apps](#apps)) and the Gateway together (the MCP server is never part of
`all` — it's always started explicitly, see [Run the MCP server](#run-the-mcp-server)).
Prefer separate terminals instead? Run each component on its own (`mdk run
kernel`, `mdk run worker <name>`, `mdk run app <name>`, `mdk run gateway`) —
that's just which commands you type, not a spec setting.

A **Worker** is a plugin package (contract + handlers) that the CLI hosts on
`WorkerRuntimeV2` — the same "caller hosts the plugin" split the monorepo examples
use. Reference one in `mdk.yaml` by **local path** (what `mdk create worker` and
`mdk add worker --path <dir>` write) or by installed package name (what `mdk add worker` writes), and describe
its seed devices under the plugin-defined `config`:

```yaml
spec:
  workers:
    - name: miner-a
      package: ./workers/my-miner      # local path (or an installed npm name)
      config:
        mock: true                     # start the plugin's mock/server.js per device
        metadata:                      # the label fields devices may carry
          rack: { type: string }
        devices:
          - id: v3-0
            opts: { host: 127.0.0.1, port: 18080, serial: WM3-DEMO-0, hashrateThs: 200, powerW: 3500 }
            metadata: { rack: rack-1 } # labels aggregate reads group and filter on
          - id: v3-1
            opts: { host: 127.0.0.1, port: 18081, serial: WM3-DEMO-1, hashrateThs: 180, powerW: 3300 }
            metadata: { rack: rack-2 }
```

`config.devices[].opts` is the plugin's own per-device config (opaque to the CLI).
`config.devices[].metadata` is optional: labels such as `rack` or `container`, each a field the Worker's `config.metadata`
declares, which the plugin never receives. The Kernel's [device metadata rules](../../backend/core/kernel/README.md#device-metadata)
cover the schema, how the labels are stored, and how to query them.
[Aggregate reads group and filter on](../../backend/core/mdk-worker/README.md#telemetry-collector) them as `metadata.<field>`.
With `mock: true` the CLI starts one simulator from `<package>/mock/server.js` per device so the Worker
talks to a mock instead of hardware. Set `mock` to a module path inside the package
(`mock: mock/cgi-server.js`) when the simulator is named differently.

#### Apps

An **app** is declared under `spec.apps[]` as
`{ name, package, config, mount? }`; the package needs an `mdk-app.yaml` and a
`mdk-plugin.json` route table in `plugin/` or at its root (`mdk create app` scaffolds both).
`spec.gateway.plugins` is rejected. That list is the whole of what
the Gateway serves. A package that ships several apps as subdirectories names
each by its subpath (`package: "@your-org/apps/ops"`):

```yaml
spec:
  apps:
    - name: agent
      package: "@tetherto/mdk-app-agent"           # installed from GitHub: mdk add app github:tetherto/mdk-app-agent; the UI calls it at /agent
      mount: /                                        # serve at the root, not /apps/agent
    - name: reporting-tool
      package: "@tetherto/mdk-app-reporting-tool"  # installed from GitHub: mdk add app github:tetherto/mdk-app-reporting-tool
    - name: site
      package: ./apps/site                            # or a local path
      config:
        agent: { provider: { kind: qvac } }
```

`mdk run` starts one runtime child process per app before the Gateway, restarts
one that exits unexpectedly, and stops them on shutdown; `mdk run app <name>`
runs a single app in the foreground instead. The Gateway serves each app under
`/apps/<name>` unless `mount` is set. An app accepts calls only from the key in
`.mdk/gateway.key`, and publishes its own keys to `.mdk/apps/<name>/runtime.key`
(read by the Gateway) and `.mdk/trusted-keys/app-<name>.pub` (its Kernel client key, which the Kernel admits).

Undeclared means unserved: any path no declared app serves gets `404`. `mdk
status` reports an app whose package does not resolve (subpath included) and
whether each app is running.

Scaffold a Worker from the bundled template (a device client for an HTTP JSON API, with
a simulator under `mock/`) — it lands under `workers/<name>`, ready to reference by local path:

```bash
node "$CLI" create worker demo-miner --dir /tmp/mdk-try   # → /tmp/mdk-try/workers/demo-miner
```

`mdk create worker` also writes the new Worker into the project's `mdk.yaml` under
`spec.workers` (with a `mock: true` seed device) so it is runnable right away;
pass `--no-stack-entry` to skip and print the snippet instead. It leaves an
existing same-named entry untouched.

The seed device is given a stack-unique identity — mock port counting up from
`18080`, and a device id/serial derived from the Worker name — so scaffolding
several Workers into one project never produces a conflict. Both matter: a
duplicate port fails the boot, and a duplicate device id is worse, because the
Kernel registers ids globally and silently keeps only the first. `mdk run`
rejects a spec that repeats a Worker name or device id, naming both offenders.

`mdk run` runs in the foreground and owns Ctrl+C (and `SIGTERM`). Components are
stopped in reverse boot order — gateway, apps, then Workers and their mocks, then the
Kernel — but the process exits regardless of how that goes: a stop that throws is
skipped, a stop that wedges is abandoned after 5s with a forced exit, and a
second Ctrl+C exits immediately. So the ports a run holds are always released
when it is stopped. If a port is still busy afterward, the run did not actually
exit — check for a forgotten foreground `mdk run` in another terminal
(`ps -o pid,stat,etime,command -p <pid>`; a `+` in `STAT` means it is still the
foreground job of a live tab).

`mdk run --detach` hands the same run to PM2 (`npm install -g pm2`), so the stack outlives the terminal; `mdk stop` and
`mdk restart` manage it and `mdk status` reports on it. The CLI reference covers the
[PM2 process name, logs and CI pattern](../../docs/reference/command-line/cli.md#mdk-run-target-name) and [how `mdk stop` ends each kind of run](../../docs/reference/command-line/cli.md#mdk-stop).

`mdk run --file <spec>` runs a second stack from the same project (an app alone
on its mock site, say) with its state under `.mdk/stacks/<name>/`, so it shares
no store, key or lock with the `mdk.yaml` stack. `mdk status` and `mdk stop` take
the same `--file`.

Each Kernel, Worker, and app runs once per project. `mdk run` takes a lock for
every one it starts (`.mdk/run/<component>.pid`) and refuses a second copy with
the pid of the first: two copies of a Worker or app share its identity keys and
store, so the second takes over the first one's network key and the first goes
unreachable. A lock left behind by a process that is gone is taken over. A
standalone Gateway or MCP server takes one too, so `mdk stop` finds it; its port
check already refuses a second copy. The lock records the process's start time
with its pid, so a pid the system has since reused is a stale lock: `mdk run`
takes it over, and `mdk stop` removes it instead of signaling an unrelated process.
The `mdk.yaml` edit lock that `mdk remove app` takes is judged the same way, so
a reused pid does not keep it waiting. On Windows, where a lock without a start time
cannot be verified, stop a running stack before upgrading the CLI.

`mdk run` does not pass over a Worker the Kernel refuses. In place of its ready line it prints
`! worker <name> not registered with the Kernel (<error>)`; where the refused Worker registered from
another process, the Kernel's own run warns instead. Both bindings the Kernel
refuses on — a device bound to the first Worker that registered it, and a Worker name bound to a key —
are persisted and outlive a restart, so the message names the binding and the `worker.terminate`
action (`client.terminateWorker('<id>')`) that releases it.

#### Private HyperDHT (local or air-gapped)

Every component talks HRPC over HyperDHT, which joins the public `*.hyperdht.org` bootstrap by default. Add
`spec.network.dht` to keep the whole stack on a private network bound to one interface:

```yaml
spec:
  network:
    dht:
      host: 127.0.0.1        # interface every DHT node binds (default 127.0.0.1; every interface with bootstrap)
      port: 31737            # UDP port of the bootstrap mdk run starts (default 31737)
      # bootstrap: [10.20.0.5:31737]  # join an existing private bootstrap instead
```

Without `bootstrap`, the process that runs the Kernel (`mdk run` or `mdk run kernel`) also runs the bootstrap at `host:port`
and stops it after the Kernel. The other targets and every command that calls the Kernel (`mdk status`, `mdk user`, `mdk rbac`)
join it. A bootstrap list that names a public HyperDHT node is refused. The
[local and air-gapped profile](../../docs/guides/deployment/private-dht.md) covers PM2 and isolated local networks.
Where outbound UDP to the public bootstrap is blocked, the Kernel, apps, and Gateway still start and no
Worker registers. The process that runs the Kernel (`mdk run` or `mdk run kernel`) warns about each Worker it could not
reach, including one hosted in another process (`the Kernel could not reach the worker at …`). It adds a hint once per
run: on the public DHT it names the blocked UDP and this setting, and on a private one it names the bootstrap a Worker
started outside `mdk run` has to join. That process writes the resolved settings to `.mdk/network.json`, which
[`dhtFromProject`](../../backend/core/mdk/README.md#dhtfromprojectprojectdir---bootstrap-dhthost-) reads for a Worker you
host yourself.

### Run the dashboard

`mdk run dashboard [name]` starts the scaffolded UI shell's dev server
(`npm run dev`). `[name]` is the directory the dashboard was scaffolded under:
`mdk create dashboard ops-ui` creates `apps/ops-ui`, so
`mdk run dashboard ops-ui` runs it, and a name the project does not have is
refused with the list of dashboards it holds. With no name it runs
`apps/dashboard`, or else the first `apps/*` app with a `dev` script, and
prints the one it chose. Unlike the Kernel,
Gateway and Workers — all booted in-process — the dashboard is a separate
Vite/React app with its own dependency tree (kept out of the project's npm
workspaces so its React is never hoisted alongside anyone else's, see
[Project layout](#project-layout)), so it always runs as its own child process.
It shares `mdk run`'s Ctrl+C/`SIGTERM` handling: the dev server is sent
`SIGTERM` and the command waits for it to exit before releasing its port.

```bash
node "$CLI" create dashboard --dir /tmp/mdk-try
node "$CLI" run dashboard --dir /tmp/mdk-try   # separate terminal from `mdk run`
```

Mock ports are also resolved at boot. The configured port is used whenever it is
free; when something else already holds it (another stack on the machine, a
Worker left running) the mock moves to the next free port and says so, since the
port is a private contract between the simulator and the plugin that dials it.
Workers step over ports their not-yet-booted neighbors declared, so one squatter
relocates one Worker rather than shifting all of them. The Gateway port is never
relocated — it is a published endpoint, so a conflict there is a fast, explicit
failure before anything boots.

Every `create` command installs dependencies by default (`--no-install` to skip):
a Worker or app installs from the project root, so npm links it through its `file:`
dependency, while the dashboard installs in place. If the project has no root
`package.json` yet, `mdk create worker` and `mdk create app` write one.
Every npm the CLI runs (`create`, `add`, `onboard`, `run dashboard`) goes through `NPM` when it is set, split on
spaces as the app setup scripts' `$NPM` is, so `NPM="sfw npm"` routes it through Socket Firewall.
When npm fails a dashboard install, it is retried once with `--legacy-peer-deps` and the retry is
reported; a second failure is a warning naming npm's exit code, with the scaffold left in place to
`npm install` by hand.

```bash
node "$CLI" run --dir /tmp/mdk-try                      # everything together: kernel + workers + apps + gateway
node "$CLI" run worker demo-miner --dir /tmp/mdk-try    # just the worker (+ its mocks)
```

### Run the MCP server

`mdk run mcp` boots a standalone [`@tetherto/mdk-mcp`](../../backend/core/mcp/README.md)
server — a separate process from the Gateway, which has no MCP code of its own.
It requires `mdk.yaml` exactly like every other `mdk run` target, and reads the same
`spec.apps` the Gateway serves: each declared app's
`mdk-plugin.json` contract is converted into MCP tools with no separate tool
authoring. Like the Gateway, it runs no app code: each tool call is forwarded to
the app's runtime, so an app's tools answer once `mdk run` has started it
(until then a call returns `ERR_APP_RUNTIME_UNAVAILABLE`). Like `dashboard`,
`mcp` is never part of the default `all` target — it's always started
explicitly, and needs the Kernel already reachable (an in-process handle isn't
available to a standalone `mdk run mcp`, so start the Kernel first: `mdk run kernel`).

```bash
node "$CLI" run --dir /tmp/mdk-try           # first, in its own terminal
node "$CLI" run mcp --dir /tmp/mdk-try       # then, in another terminal
```

The server listens on `spec.mcp.port` if set in `mdk.yaml`, else
`spec.gateway.port + 100`:

```yaml
spec:
  gateway:
    port: 3000
  mcp:
    port: 3100   # optional — defaults to gateway.port + 100
    allowWrite: false        # optional — same as `mdk run mcp --allow-write`
    allowTools: [demo.summary]  # optional — expose only these tool ids (write tools included)
```

Tools that are not declared read-only (`"safety": "read-only"` on the route, as the
`mdk create app` template does for its summary route) stay hidden unless you pass `--allow-write`
(or set `spec.mcp.allowWrite`) or name them in `allowTools`. The CLI owns
`Ctrl+C`/`SIGTERM` and closes the server itself.


### Check the stack

`mdk status` is a one-shot report — it never starts, stops, or repairs
anything. Its one write is the CLI's own caller key, published to
`.mdk/trusted-keys/cli.pub` so the fail-closed Kernel answers its probe. It covers
the **environment** (Node 24 or newer, npm within the CLI's `engines.npm`, package manager, `mdk.yaml` validity, and
whether every declared Worker and app package actually resolves) and the **stack**
(Kernel, Gateway, each Worker with its state, health, and device count, and each app).

```bash
node "$CLI" status --dir /tmp/mdk-try
node "$CLI" status --dir /tmp/mdk-try -o json | jq .health
```

Liveness is probed, never inferred from files: `.mdk/kernel.key` and
`.mdk/keys/*.key` survive a shutdown by design (the keys are stable across
restarts), so the Kernel is probed over HRPC with that key and the Gateway over
HTTP on its configured port (any answer below `500` counts). An app runtime accepts
calls from the Gateway's key only, so an app counts as running while a live
process holds its run lock. For an app `mdk run` supervises, its runtime must also
have reported ready and still be alive.

Its [exit codes](../../docs/reference/command-line/cli.md#mdk-status) make it scriptable (`mdk status && deploy…`), and `--wait` keeps checking until the
stack is up.

`mdk doctor` checks the project on disk without contacting the stack, so it works on a project that isn't running, and it
writes nothing. It runs the same environment checks as `mdk status`, then checks every `@tetherto/mdk-*` dependency of the
project: the root `package.json`, each scaffolded app with its `ui-src`, each scaffolded Worker, and every package `mdk.yaml`
declares. Each dependency must be installed from the registry at a version in the MAJOR this CLI runs, and the report names
every one that isn't. On `0.x`, where a MINOR release can break a public interface, the version must also be in the CLI's MINOR.

```bash
node "$CLI" doctor --dir /tmp/mdk-try
node "$CLI" doctor --dir /tmp/mdk-try --registry -o json | jq .dependencies.findings
node "$CLI" doctor --dir /tmp/mdk-try --security
```

`--security` runs the [security checks](../../docs/reference/command-line/cli.md#security-checks) instead, which need no `mdk.yaml`.

| Finding               | Level   | Fires when                                                                                     |
| --------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `not-published`       | Error   | The dependency is declared as, or installed from, a path, a link, or a git or URL source       |
| `not-published`       | Warning | The path leads into the MDK checkout this CLI runs from, where the CLI writes such links itself |
| `not-published`       | Warning | The path leads into a clone under `~/.mdk/src`, where `mdk onboard` installs the catalog Workers from |
| `not-installed`       | Error   | The dependency is declared but no copy is installed; an optional dependency is exempt          |
| `not-installed`       | Error   | The dependency links into a clone under `~/.mdk/src` that is not on this machine, as on a fresh CI runner |
| `not-installed`       | Warning | The dependency is missing from an app's `ui-src`, which is needed only to rebuild the app's UI |
| `wrong-major`         | Error   | The installed version is in another MAJOR than this CLI, or on `0.x` in another MINOR          |
| `wrong-major`         | Error   | As above, for a package linked from a `~/.mdk/src/mdk-main-<commit>` clone that `mdk onboard` fell back to before the release tag was published |
| `not-on-registry`     | Error   | With `--registry`: npm can't find the installed version on the registry it uses                |
| `registry-unverified` | Warning | With `--registry`: the registry didn't answer; `mdk doctor` stops asking after the first one   |

`mdk doctor` skips the catalog apps that install from their own repository (`@tetherto/mdk-app-agent`,
`@tetherto/mdk-app-operation-center`, and `@tetherto/mdk-app-reporting-tool`), because they version independently, and still
checks the MDK packages they depend on. It exits `0` when every check passes, warnings included, `4` when an environment
check fails, as `mdk status` does, `1` when a dependency fails or the directory doesn't exist, and `2` for an unknown
`--output` format.

Notes:

- `mdk skill add` resolves `@tetherto/mdk-skill` through node/npm (no path walking),
assembling on demand inside the monorepo and copying the bundled skills once
published
- `mdk create dashboard` (and the onboarding UI step) scaffold the MDK UI shell from
[`examples/mdk-ui-shell-template`](../../examples/mdk-ui-shell-template/README.md) (a real, runnable
Vite app that doubles as the template). **Inside the monorepo** it copies that template locally (no network)
and rewrites the template's `file:` MDK deps to absolute links into the
monorepo's `ui/packages/*`. **Standalone**, it copies the template from `MDK_DASHBOARD_TEMPLATE_DIR` when that is
set, and otherwise downloads the same subtree from GitHub (`tetherto/mdk .../examples/mdk-ui-shell-template`) via
`degit`, which needs network access, and pins MDK deps to a published range. Either way it copies
`.env.example` → `.env` with `VITE_GATEWAY_URL` pointed at this stack's gateway
port. The [command's flags and target directory](../../docs/reference/command-line/cli.md#mdk-create-dashboard-name) are in the CLI reference.

- The scaffolded dashboard is a normal Vite app: `npm run build` inside it
produces a `dist/` you serve however you serve static assets. `mdk create dashboard`
only sets `VITE_GATEWAY_URL`/`VITE_OAUTH_BASE_URL` for local dev against this
stack — update `apps/dashboard/.env` before building for any other target.
- Reset a scratch run with `rm -rf /tmp/mdk-try`

Or link it as a real `mdk` command (optional; best for testing):

```bash
cd packages/cli
npm run build && npm link   # exposes a global `mdk`

mkdir mdk-try && cd mdk-try
mdk --help
mdk skill add --client cursor
mdk create dashboard
mdk onboard

# when done: npm rm -g @tetherto/mdk-cli
```

## Adding and validating apps and workers

```bash
# From npm (a scope, a version range and, for packages that ship several apps, a subpath all work)
mdk add app @your-org/mdk-app-ops-center@^1
mdk add worker @your-org/mdk-worker-rig
# From GitHub: github:owner/repo[#ref], owner/repo or a github.com URL
mdk add app github:me/my-app#v0.2.0 --name ops
mdk remove app ops            # the reverse of `mdk add app`

mdk validate app ops          # the app mdk.yaml lists as `ops` under spec.apps
mdk validate worker rig --json
mdk validate app --path . --smoke --strict --json   # a vendor's app repo in CI
```

`mdk add` runs `npm install --ignore-scripts --save-exact <source>` in the project (so npm records the exact version in
`package.json`, and no install script of an unchecked package runs; for a GitHub source, `mdk add` then writes the
commit the lockfile resolved into the dependency spec in `package.json` and into the root entry of the lockfile,
`github:<owner>/<repo>#<sha>`), checks the installed package with the same
rules as `mdk validate`, and only then adds it under `spec.apps` / `spec.workers` in `mdk.yaml`, keeping the file's
comments and formatting. A refused package leaves `mdk.yaml` untouched and puts `package.json` and the lockfile back, so
it neither stays installed nor replaces a version an app already runs. Adding the same package again updates it under
the name it already has; giving it another `--name` adds it as a second app. A GitHub source has to be installed (no
`--no-install`), because its package name is only known after npm has fetched it. A Worker whose package ships `mock/server.js` is added with
`mock: true`; one that ships its simulator under another single `mock/*server*.js` name is added with that
path, and one with no bundled mock is added without `mock`. `mdk add worker` seeds each device's
`config.devices[].opts` from the package's `smoke.config.js`; without a mock, that gives the option keys with `null`
values for you to fill in with your hardware's address. The CLI reference covers
[the seeding rules, `--seed-opts` / `--no-seed-opts`, and `--path <dir>` for a package already on disk](../../docs/reference/command-line/cli.md#mdk-add-app-source-and-mdk-add-worker-source).

An app runs as its own service account, `app:<name>`, which `mdk add app` records on its `spec.apps` entry, with a new credential in
`.mdk/credentials/apps/<name>.json` that stays in this instance and never ships in the package. Install also writes a role
`app-<name>` and its binding into `spec.rbac`, granting exactly the Kernel access the app's `mdk-app.yaml` `permissions` request;
`mdk create app` and `mdk onboard` write the same grant for the apps they list, unless you decline high-risk access at onboard's prompt. The
role is then the operator's: narrowing or removing it survives a re-add of the same package. When a new version requests different
access, `mdk add app` shows both rule sets and refuses until you pass one of the flags below.

| Flag                   | Effect when the app's requested Kernel access changed                     |
| ---------------------- | ------------------------------------------------------------------------- |
| `--accept-permissions` | Replaces the role with the new request, dropping any narrowing you made   |
| `--keep-permissions`   | Keeps the role as it is and records the new request as seen               |

`mdk add app` prints the rules before it writes a role. High-risk access, `policy: write`, `identities: write`,
`actions: delegate`, `actions: vote`, `devices: write` on every device or across brands (no `resourceNames`, or a pattern
such as `miner/*`), or `workers: delete` on every Worker (no `resourceNames`, or a `*` in one), is granted only with `--accept-permissions` or a yes at the prompt in an interactive terminal. Without a
terminal and without the flag, the add is refused with the high-risk rules named, and `mdk.yaml` and `package.json` are
left as they were. If `mdk.yaml` changes under the app's role while the prompt is open, the add writes nothing and asks you
to re-run.

When you add the official `@tetherto/mdk-app-agent` app, `mdk add app` also downloads its default managed QVAC model into the local cache with a progress bar so the first `mdk run` starts from disk. Pass `--no-model` to skip the download (for example when pointing the agent at an external inference server); if a download is skipped or fails, the install still succeeds and `mdk run` fetches the model on start.

`mdk remove app <name>` undoes `mdk add app` and prints what it removed. The CLI reference lists
[what it removes, what it keeps, and when it refuses](../../docs/reference/command-line/cli.md#mdk-remove-app-name).

`mdk validate app <name>` and `mdk validate worker <name>` take the name the component has in `mdk.yaml` (as
`mdk run app <name>` does), from the project in `--dir` (default `.`), and check the package that entry resolves to.
`mdk validate app` checks `mdk-app.yaml`, its version against `package.json`, the permission rules, and the
route table (`plugin/mdk-plugin.json`, else `mdk-plugin.json` at the package root), by the same rules the app
runtime and the Gateway apply at boot: a reverse-DNS `id`, a semver `version`, and handlers that resolve inside
the plugin directory, paths that start with `/` and appear once per method, handlers (and `main`) that compile, and
route schemas the Gateway and the MCP server will run: no `pattern` or `patternProperties`, no `format` outside the safe
list (`email`, `uri` and `regex` are out), and no `$ref` that does not resolve inside the same schema part, else the app
is not served (`ERR_GATEWAY_ROUTE_SCHEMA_PATTERN`, naming the route and each JSON path). Permission
rules must name Kernel resources (`devices`, `workers`, `commands`, `actions`, `policy`, `identities`) with verbs those resources take,
and `permissions` must be there (`[]` when the app makes no Kernel call). An app named in `mdk.yaml` is also checked against
`spec.rbac`: a policy that binds nobody, no `app-<name>` role, a role that differs from what the manifest requests, or no binding
for `app:<name>` each fail the check with the command that fixes it, since the Kernel would refuse the app's calls.
The route table is then checked against the [route-table schema](../../backend/core/app-runtime/docs/route-table-fields.md): its
rules for the OpenAPI-shaped form are warnings, or errors in a table that declares `routeTableVersion`, and a route without a
`description` gets a warning, since its MCP tool falls back to the app's description and, unless `http.description` is set,
an HTTP reference generated from the table would show its purpose as "Not declared". `--strict` turns these
warnings into errors, as it does every warning.
Unknown `mdk-app.yaml` keys are reported, so a typo does not pass silently. It warns, without failing, about a route
that sets `permissions` (`spec.rbac` never reads them) and about a request body schema that would lose a JSON `null` to
the Gateway's [type coercion](../../backend/core/gateway/README.md#request-forwarding). `mdk validate worker` checks `package.json`
and the `mdk-contract.json` Worker Plugin contract: at least one telemetry entry or command, command `params` as lists,
and handlers resolved on disk and compiling. Nothing is run, so a module that throws when loaded only shows when the
component starts. Both exit 1 on any error.

`mdk validate worker --path <dir>` checks a package directory that no `mdk.yaml` declares, such as a vendor's own
repo in CI. `--smoke` adds behavioral checks against the package's bundled mock, which `setup()` in its
`smoke.config.js` starts. While the mock runs, every telemetry channel must return its declared type and every sample
command in `commands` must succeed. After `teardown()`, every channel and command must fail with an `ERR_*` error code
within `--timeout`, except a `health` channel reporting a status other than `OK`, and the channels `offlineTelemetry`
lists because the Worker serves them from its own store. A `setup()` that returns no `teardown()` fails the run with
`ERR_SMOKE_NO_TEARDOWN`. Device opts that no `setup()` produced (inline JSON, a `.json` file, or a module without `setup`,
passed with `--smoke-config`) start no mock, so their run skips the device-stopped checks with a warning.
A `--smoke` run, for a Worker or an app, exits with its verdict once it has reported, even when the package leaves a socket or
a timer open. The [Worker testing guide](../../docs/guides/workers/test-a-worker.md#check-the-package)
lists every `smoke.config.js` field. `--strict` holds a legacy contract to the full v1 requirements, so the gaps a
contract without a `contractVersion` stamp reports as warnings become errors instead. A stamped contract is already held
to them, and the [contract validation reference](../../backend/core/mdk-worker/README.md#contract-validation) covers
which requirements sit at that tier.

`mdk validate app --path <dir>` is the same vendor-CI check for an app. The [listing criteria](../../CONTRIBUTING.md#listing-criteria)
name the flags a Worker or app has to pass with before it is listed. For an app, `--smoke`
loads the app's routes and `main` through the app runtime's own loader and calls every route against an in-memory
Kernel that serves a mock fleet and grants the app exactly its `mdk-app.yaml` `permissions`, as `mdk add app` would.
No Kernel, Gateway, or DHT runs. `--strict` turns every warning into an error, including install scripts in
`package.json` (which `mdk add` never runs) and a route `--smoke` could not call.

| Smoke check                                                  | Fails when                                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Routes load and every handler exports a function             | A handler or a module it requires throws, or does not export a function         |
| `main` runs to completion                                    | `main` rejects, throws or does not settle within `--timeout`                    |
| Each route answers with JSON or an `ERR_*`                   | The route throws a non-`ERR_*` error, returns a value JSON cannot encode, or hangs |
| Each route stays within the permissions in `mdk-app.yaml`    | The route makes a Kernel call the declared rules, `resourceNames` included, do not grant |
| A read-only route makes no Kernel write                      | A route the Gateway authorizes as `get` or `list` (or one marked `safety: read-only`) sends a command or another write |
| Each route answers with JSON or an `ERR_*` while the Kernel is down | The route hangs or crashes once every Kernel call fails with `ERR_MDK_CLIENT_UNAVAILABLE` |

`smoke.config.js` at the app root is optional. Its `setup()` returns these fields, and `--smoke-config` takes the same object
as inline JSON or a `.json` file.

| Field      | Default                                         | Description                                                            |
| ---------- | ----------------------------------------------- | ---------------------------------------------------------------------- |
| `workers`  | One worker `smoke` with one device `smoke-0`    | The mock fleet: `[{ workerId, family?, brand?, devices: [{ id, telemetry?, state?, capabilities? }] }]`. `telemetry` maps a query type to its reply |
| `requests` | None                                            | A sample `{ params, query, body, headers }` per route id. A route with a path param or required input and no sample is skipped with a warning |
| `config`   | None                                            | Operator config over the manifest's `config` defaults                  |
| `teardown` | None                                            | Stops whatever `setup()` started                                       |

## Access policy

`spec.rbac` in `mdk.yaml` decides who may do what, at the Gateway (users), the MCP server (agents) and the Kernel (apps). No matching
rule means denied, and a stack without `spec.rbac` denies everything. The [RBAC library](../../backend/core/rbac/README.md) defines the
rule shape and vocabulary. Every `mdk.yaml` load validates the policy and lists each problem with its path.

```bash
mdk rbac apply          # validate spec.rbac and hand it to the running Kernel
mdk rbac show -o json   # compare spec.rbac with the policy the Kernel enforces
```

The Kernel applies `spec.rbac` each time `mdk run` starts it. `mdk rbac apply` switches a running Kernel to an edited policy at once;
if the Kernel refuses it, the policy in force stays. Both commands exit 1 when the Kernel is down, or the policy could not be applied or read
(a refused policy, an account without the permission, or an expired session).

## Users and service accounts

Every caller signs in to the Kernel's [token issuer](../../backend/core/identity/README.md) and gets a short-lived access token plus a
refresh token that rotates on every use. Users sign in with a password. Service accounts (each app as `app:<name>`, each AI agent by
name) sign in with their own Ed25519 key.

```bash
mdk run kernel &                                  # users live in the Kernel, so it must be running
mdk user add ops@example.com --admin              # the first admin: prompts for a password, binds the user to `admin`
echo "$PW" | mdk user add ci-bot --password-stdin --group ops-team
mdk serviceaccount add operator-agent             # an AI agent's credential, then bind it in spec.rbac (`mdk sa` is the alias)
mdk sa list
```

`mdk user add --admin` writes the `admin` role (`resources: ["*"]`, `verbs: ["*"]`) when `spec.rbac` has none, binds the user to it,
and applies the policy to the running Kernel. Full access is an ordinary role, so a stack has it only once a binding grants it.
Passwords come from a prompt typed twice or from `--password-stdin`, never from a flag value.

| Command                                   | Effect                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| `mdk user add <name>`                     | Creates or updates a user (`--email`, `--group`, `--admin`, `--no-password`)               |
| `mdk user passwd <name>`                  | Sets the password and ends the user's sessions                                             |
| `mdk user disable <name>` / `enable`      | Stops or restores sign-in; disabling ends the user's sessions                              |
| `mdk user remove <name>`                  | Deletes the user; their `spec.rbac` bindings stay until you remove them                    |
| `mdk user list`                           | Lists users, with `-o json \| yaml`                                                        |
| `mdk sa add <agent>`                      | Creates an agent credential in `.mdk/credentials/agents/` and registers it with a running Kernel |
| `mdk sa rotate <name>`                    | Replaces an app's or agent's key; the old key's sessions end                               |
| `mdk sa remove <agent>`                   | Deletes an agent's credential and registration; fails for a name that has neither          |
| `mdk sa list`                             | Lists credentials here against what the running Kernel registered; exits `1` when the registrations could not be read |
| `mdk sa token <name>`                     | Prints a short-lived access token for an agent's HTTP client (`-o json` adds the refresh token) |

A Node script that reads the stack signs in as an agent account: `mdk sa add <name>`, a binding in `spec.rbac`, then
`createMdkClient(await clientConfigFromProject(projectDir, { account: '<name>' }))` from
`@tetherto/mdk-core/lib/project-client`, which the
[script walkthrough](../../backend/core/client/README.md#read-your-stack-from-a-script) runs end to end.

Every `mdk run` registers exactly the stack's apps and this instance's agents with the Kernel, creating a missing app credential, so
an app removed from `spec.apps` loses its account at the next start. Deleting `.mdk/` deletes the users and credentials with it.

The Kernel checks every call against `spec.rbac`. Each app runtime signs in as its app's account with the credential above,
and the CLI signs in as its own account, `mdk-cli` (`.mdk/credentials/agents/mdk-cli.json`). So the CLI may do only what a
binding grants it. `mdk onboard` writes one binding `mdk-cli` to an `admin` role holding wildcards; for an existing stack,
`mdk rbac init` writes it, plus each app's grant from its `mdk-app.yaml`:

```bash
mdk rbac init     # bind mdk-cli to admin, mdk-gateway and mdk-mcp to policy: read, grant every app its Kernel access, apply
```

`mdk rbac init` prints each app role it is about to write, and treats high-risk access as `mdk add app` does: it grants it
only with `--accept-permissions` or a yes at the prompt in an interactive terminal. Without either, it names each app and
its high-risk rules and writes nothing. If `mdk.yaml` changes under a role it showed while the prompt is open, it writes
nothing and asks you to re-run.

A Gateway started on its own (`mdk run gateway`) signs in as `mdk-gateway` to read the policy it enforces, and the MCP server
(`mdk run mcp`) as `mdk-mcp`; under `mdk run` the Gateway uses the in-process Kernel's policy directly. Each AI agent connects to
the MCP server with its own account's token (`mdk sa add <agent>`, then `mdk sa token <agent>` or the agent signing in itself),
sees only the tools its roles allow, and reaches apps as itself. `spec.mcp.token`, `spec.mcp.identity` and
`spec.gateway.config.authVerifier` are refused: spec.rbac replaces all three. Either way every app route needs a bearer token and a `spec.rbac` rule: users
sign in at `POST /auth/login` (a scaffolded dashboard does this with a password form), and the Gateway answers `401` or `403`.

The CLI acts as a user once you sign in:

```bash
mdk login qa-user@example.com   # prompts for the password; or --password-stdin
mdk whoami                    # qa-user@example.com, until the session runs out
mdk logout                    # back to mdk-cli
```

The session lives in `.mdk/session.json` (0600) and is renewed as it is used. While it lasts, `mdk status`, `mdk user`, `mdk sa`
and `mdk rbac` act as the user, with what `spec.rbac` binds the user to; an expired session is an error, never a quiet return
to `mdk-cli`.

`mdk run` and `mdk run kernel` refuse to start when `spec.rbac` binds no user and no group, and its bound subjects
include nobody who may write the policy, as after `mdk create app` on a stack with no admin yet: that Kernel would
refuse the policy `mdk rbac init` hands it, so `mdk rbac init` comes first. A policy that binds a user keeps
`policy: write` optional, so that stack boots and policy changes go through `mdk.yaml` and a restart. They warn at start
when `mdk-cli` has no binding, or when an app has none, except an app whose `mdk-app.yaml` declares `permissions: []`:
it gets no binding, by design. A role you edited is left alone by `mdk rbac init`. When a running Kernel refuses the new
policy because its policy in force does not let `mdk-cli` apply one, restarting the Kernel applies `mdk.yaml` at boot.

## Errors

The CLI raises these codes itself. A code from the Kernel, a Worker, or an app is listed in the README of the package that throws it.

| Code                           | Fires when                                                                                       | Fix                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `ERR_CLI_SESSION_INVALID`      | `.mdk/session.json` exists but is not valid JSON, or lacks a session field                       | Sign in again with `mdk login`, or remove it with `mdk logout` |
| `ERR_CLI_SESSION_EXPIRED`      | A command that acts as the signed-in user finds no session, a refresh token past its expiry, or a refresh the issuer refuses | Sign in again with `mdk login`                             |
| `ERR_SMOKE_NO_CONFIG`          | A Worker smoke run has no `--smoke-config` and the Worker directory has no `smoke.config.js`     | Add `smoke.config.js`, or pass `--smoke-config`            |
| `ERR_SMOKE_NO_TEARDOWN`        | A Worker's smoke config `setup()` returns no `teardown()` to stop the mock with                  | Return `teardown` from `setup()`. A config that starts nothing passes plain device opts with `--smoke-config` instead. |
| `ERR_SMOKE_CONFIG_INVALID`     | An app's `smoke.config.js` has a `workers` list of the wrong shape, or a device name the Kernel's naming rules refuse. A Worker's smoke config `setup()` returns something other than an object. | Fix the field the message names                            |
| `ERR_SMOKE_TIMEOUT`            | A handler, route, `main`, `onReady` callback, or `teardown()` does not settle within `--timeout` | Fix the step the message names, or raise `--timeout`       |
| `ERR_SMOKE_ACTION_UNSUPPORTED` | An app under `--smoke` calls a Kernel action the mock Kernel does not serve, such as a sign-in action | Keep that call out of the routes `--smoke` exercises       |
| `ERR_TELEMETRY_UNKNOWN`        | An app under `--smoke` pulls a telemetry type its mock device does not define                    | Add the type to the device's `telemetry` in `smoke.config.js` |

## Command surface

| Group            | Commands                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| Set up           | `mdk onboard`                                                                                             |
| Build            | `mdk create worker <name>`, `mdk create app <name>`, `mdk create dashboard [name]`, `mdk add app <source>`, `mdk add worker <source>`, `mdk remove app <name>`, `mdk validate app <name>`, `mdk validate worker <name>` |
| Run              | `mdk run [target] [name]` (target: `all`\|`kernel`\|`gateway`\|`mcp`\|`worker <name>`\|`app <name>`\|`dashboard [name]`), `mdk status`, `mdk doctor` |
| Auth             | `mdk rbac init`, `mdk rbac apply`, `mdk rbac show`, `mdk user …`, `mdk serviceaccount …`, `mdk login`, `mdk logout`, `mdk whoami` |
| Agent enablement | `mdk skill add`                                                                                           |
| Meta             | `mdk version`                                                                                             |

Global flags:

| Flag                 | Status   | Type      | Default | Description                                        |
| -------------------- | -------- | --------- | ------- | -------------------------------------------------- |
| `-o, --output <fmt>` | Optional | `string`  | `table` | Output format for data: `table`, `json`, or `yaml` |
| `-v, --verbose`      | Optional | `boolean` | `false` | Turn on the MDK components' debug logs, by setting `DEBUG=mdk:*` unless `DEBUG` is already set |
| `--debug`            | Optional | `boolean` | `false` | Print the stack trace of an unexpected failure     |
| `--version`          | Optional | `boolean` | `false` | Print the CLI version and exit                     |
| `-h, --help`         | Optional | `boolean` | `false` | Print usage help and exit                          |

## Next steps

- See [`instruction.md`](instruction.md) for the full guide (conventions, output
rules, and definition of done). Read it before contributing, especially if you
are an AI coding agent.

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
