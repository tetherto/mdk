---
title: Build a third-party app
description: "Ship an MDK app from your own repository: scaffold it, declare its Kernel access, write its routes and UI, then publish and list it"
docs@tether_slug: guides/apps/build-an-app
lastReviewedAt: "1.0.0"
---

## TL;DR

An [app package][whats-an-app-anatomy] is:

- `mdk-app.yaml` at the package root
- A route table in `plugin/mdk-plugin.json`, and the controller file each route's `handler` names
- A UI module that `mdk create app` scaffolds in `ui-src/` and builds into `ui/index.js`, which a routes-only app deletes

The listing gate is the exit code of `mdk validate app --path . --smoke --strict`, which you run when you [test the app][test-an-app].

## Overview

> [!TIP]
> Want a quick tutorial first? [Build your first app with a UI][first-app] takes a clean machine to a running app in about 10 minutes.

This guide is for anyone who wants to ship an app: a set of HTTP routes over Worker data with a page in the MDK dashboard.
The final app lives in your own public or private repository.

Use this guide to walk through creating your app from an empty repository to a listing request: scaffolding the package, declaring its Kernel access,
writing routes and controllers, shaping the starter UI, unit-testing the controllers, publishing to npm or GitHub, and requesting a listing.
[Testing the finished package][test-an-app], from the listing gate to an operator-style install, is its own guide, and the listing itself is a
separate PR to the [supported apps reference][supported-apps].

## What you get

```text
mdk-app-fleet/
├── package.json           # npm identity; `files` decides what ships
├── mdk-app.yaml           # manifest: id, version, displayName, permissions, config
├── README.md              # what operators read before installing
├── smoke.config.js        # you add this: sample requests and a mock fleet for the gate
├── plugin/
│   ├── mdk-plugin.json    # route table
│   ├── types.d.ts         # response types, shared by the controllers and the UI
│   ├── lib/client.js      # the app's Kernel client
│   └── controllers/       # one module per route
├── test/                  # controller unit tests, run by `npm test`
├── ui-src/                # UI source and its build tooling, not published
└── ui/                    # the built UI module, committed and published
```

`mdk create app --flat` scaffolds everything except `smoke.config.js` from the [app template][app-template]. The
scaffold's `files` list ships `mdk-app.yaml`, `plugin/`, `ui/`, and `README.md`, so tests, `ui-src/`, and `smoke.config.js` stay in your repository.

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- The [`mdk` CLI installed][cli-install]
- A basic understanding of [what an app is][whats-an-app] and [how MDK works][architecture]

  > An app serves HTTP routes upward to people and agents and reads and commands devices through the Kernel;
  > a [Worker][build-a-worker] speaks a device protocol downward to hardware.

- A Git repository for the app, and (optionally) an npm account with publish rights to your scope
- Comfort with plain async JS for the controllers, and React with TypeScript if the app has pages

<Steps>

<Step>

### Scaffold the package

#### 1.1 Create the repository

Scaffold at the repository root. `--flat` writes the package into the current directory, the layout that
`mdk add app github:<owner>/<repo>` installs and `mdk validate app --path .` checks, and it touches no MDK project:

```bash
mkdir ~/mdk-app-fleet && cd ~/mdk-app-fleet
git init
mdk create app fleet --flat --org your-org --id io.your-org.fleet
```

`--org` scopes the npm package name to `@your-org/fleet`, and `--id` writes your reverse-DNS app id into `mdk-app.yaml` and
the UI source. The command installs dependencies and builds the starter UI, so it needs network access. It refuses a
directory that holds an `mdk.yaml`, and one that holds a file the scaffold writes unless you pass `--force`.

> Run every later command from `~/mdk-app-fleet`, your app's repository root, not an MDK project.

Expected output includes:

```text
✔ Scaffolded app fleet → /home/you/mdk-app-fleet
  package @your-org/fleet
  ✔ Built the starter UI → ui/index.js (source in ui-src/)
```

<details>
<summary>Other lines you may see</summary>

Depending on your git version, `git init` prints a `hint:` block about the default branch name. It changes nothing in this
guide.

npm 11 can also print `npm warn install-scripts` lines naming `esbuild`, which
[the CLI reference explains][cli-install-scripts].

</details>

#### 1.2 Name the package

Give the package the `mdk-app-` prefix, the naming convention, in `package.json`:

```json
{
  "name": "@your-org/mdk-app-fleet"
}
```

The scaffold copied the old name into `plugin/mdk-plugin.json` too, so set the same name there:

```json
{
  "name": "@your-org/mdk-app-fleet"
}
```

`mdk add app` installs the app under the name `fleet`, from GitHub or npm alike, because the CLI drops the npm scope and the
`mdk-app-` prefix. An app carries these names:

| Name          | Where it lives                                   | Rules           | Who sets it  |
| ------------- | ------------------------------------------------ | --------------- | ------------ |
| App id        | `id` in `mdk-app.yaml` and in `ui-src/index.tsx` | Lowercase reverse-DNS such as `io.your-org.fleet`, treated as permanent | You |
| Package name  | `name` in `package.json`                         | An npm name, `@your-org/mdk-app-<name>` | You |
| Instance name | `spec.apps[].name` in an operator's `mdk.yaml`   | `^[a-z][a-z0-9-]*$` and unique in the stack. Defaults to the package name without its scope and `mdk-app-`. It also sets the route prefix `/apps/<name>` and the service account `app:<name>`. | The operator |

Do not add `preinstall`, `install`, or `postinstall` scripts. `mdk add app` installs with `--ignore-scripts`, so they never run, and `--strict` fails
on them.

</Step>

<Step>

### Declare the Kernel access

#### 2.0 Request permissions in `mdk-app.yaml`

The Kernel checks every call a controller makes against the app's own service account, `app:<name>`, and a call made through `req.mdk` is checked
against the signed-in user too. `permissions` in `mdk-app.yaml` is the access you request from the operator's `spec.rbac`. `mdk add app` writes it as
the role `app-<name>`, which the operator may narrow, and the key is required even when the app makes no Kernel call (`[]`).

The fleet app's summary route lists Workers and its power-mode route commands a device, so replace the scaffold's `permissions` line in `mdk-app.yaml`
with:

```yaml
permissions:
  - resources: [workers]
    verbs: [list]
  - resources: [devices]
    verbs: [write]
```

A rule names a Kernel resource and the verbs that resource takes. Only these resources are valid, and the
[RBAC library][rbac-readme] defines the rule shape:

| Resource     | Verbs                               | `resourceNames` scope                                                    |
| ------------ | ----------------------------------- | ------------------------------------------------------------------------ |
| `devices`    | `read`, `write`                     | `family/brand/worker/device`, such as `miner/antminer/antminer-a/AM-001` |
| `workers`    | `list`, `read`, `delete`            | `family/brand/worker`                                                    |
| `commands`   | `read`                              | None                                                                     |
| `actions`    | `read`, `write`, `vote`, `delegate` | None                                                                     |
| `policy`     | `read`, `write`                     | None                                                                     |
| `identities` | `read`, `write`                     | None                                                                     |

Each client call needs one permission:

| Client call                                                                                                                                                                        | Needs            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `listWorkers()`                                                                                                                                                                    | `workers: list`  |
| `pullTelemetry()`, `pullState()`, `getCapabilities()`, `queryDevices()`, `pullSnapshot()`, `pullAggregate()`, `pullWorkerQuery()`, `getCommandStatus()`, `getCommandStatusBatch()` | `devices: read`  |
| `sendCommand()`, `sendCommandBatch()`                                                                                                                                              | `devices: write` |

To find devices by the labels their Workers declare, such as a container or rack, use [`queryDevices()`][client-query-devices].

Request the least access the routes use. Add `resourceNames` when the app targets one family, for example `["miner/*"]` for every miner or
`["power-meter/*"]` for every power meter. A rule without `resourceNames` covers every device.

> [!IMPORTANT]
> When a release changes `permissions`, `mdk add app` shows the old and new rules and refuses until the operator passes `--accept-permissions` or
> `--keep-permissions`. Widen access only when a route needs it, and say so in your release notes. The operator has to accept
> [high-risk access][cli-high-risk] with `--accept-permissions` or at a prompt, so explain in your README why the app needs it.

</Step>

<Step>

### Write the routes and controllers

#### 3.1 Declare the routes

`plugin/mdk-plugin.json` lists one entry per route. The scaffold's `fleet.summary` route is a read. This `fleet.set-power-mode` route is a write,
modeled on `site.miner-command` in the [MVP site][mvp-site-routes], MDK's example mining site in `examples/mvp-site`. Add it to the `routes` array:

```json
{
  "id": "fleet.set-power-mode",
  "description": "Sets the power mode of one device, as the signed-in user.",
  "handler": "./controllers/set-power-mode.js",
  "safety": "write",
  "errors": ["ERR_INVALID_POWER_MODE", "ERR_DEVICE_NOT_FOUND"],
  "http": {
    "method": "POST",
    "path": "/api/fleet/devices/{deviceId}/power-mode",
    "parameters": [
      { "in": "path", "name": "deviceId", "required": true, "schema": { "type": "string" } }
    ],
    "requestBody": {
      "required": true,
      "content": {
        "application/json": {
          "schema": {
            "type": "object",
            "required": ["mode"],
            "properties": { "mode": { "type": "string", "enum": ["eco", "normal", "high"] } }
          }
        }
      }
    }
  }
}
```

The following fields decide what the Gateway enforces and what operators and agents see:

- `safety` is `read-only` or `write`. `mdk run mcp` turns routes into agent tools and withholds every write route unless it starts with
  `--allow-write`.
- `description` is what operators and agents read, so put the constraint in it and not only a label
- `parameters` and `requestBody` are enforced by the Gateway before your controller runs, and a violation answers `400`. Their
  schemas may not use `pattern`, `patternProperties`, or a `format` outside the Gateway's [safe list][gateway-schema-rules], such as
  `email` or `uri`: the Gateway refuses the whole app, the MCP server withholds all its tools, and `mdk validate app` and `mdk add app`
  fail it. Check those in the controller instead.
- `path` is declared without the `/apps/<name>` prefix, which the Gateway adds, and path parameters use `{param}`

Do not put `permissions` on a route. `spec.rbac` decides who may call a route, so the field gates nothing, and the gate warns about it. Declare a
nullable number, string, boolean, or array as a type list such as `"type": ["number", "null"]`. In a request body, an `anyOf` that pairs a null
branch with a scalar one lets the Gateway's [type coercion][gateway-coercion] turn a JSON `null` into `0`, `""`, `false`, or an array, and the
gate warns about that too.

The route table also takes a flat `method`/`path` form and `#namedExport` handlers, and the
[real manifests to start from][gateway-apps-route-table] are on the Gateway apps page.

#### 3.2 Write the controllers

Every controller exports `async function (req)` and returns plain data, which goes out as a `200` JSON body. The scaffolded
`plugin/controllers/summary.js` is the read pattern: it calls the Kernel through the app's client and, when the Kernel is unreachable,
answers with a degraded result instead of failing, so the route stays callable during boot. Check for the error's `code`:

```js
const mdkClient = require('../lib/client')

try {
  const { workers } = await mdkClient.listWorkers()
  // ...
} catch (err) {
  if (err && err.code === 'ERR_MDK_CLIENT_UNAVAILABLE') return { ok: true, kernelConnected: false }
  throw err
}
```

`plugin/controllers/set-power-mode.js` is the write pattern:

```js
'use strict'

const POWER_MODES = ['eco', 'normal', 'high']

module.exports = async function setPowerMode (req) {
  const { deviceId } = req.params
  const mode = req.body && req.body.mode
  if (!POWER_MODES.includes(mode)) throw new Error('ERR_INVALID_POWER_MODE')

  // Sent as the signed-in user: the Kernel checks their rules as well as the app's.
  const result = await req.mdk.sendCommand(deviceId, 'setPowerMode', { mode })

  // A command the Kernel will not queue (unknown device, undeclared command, bad params) comes back as
  // status REJECTED. An access refusal throws ERR_KERNEL_ACTION_FORBIDDEN before this line.
  if (result.status === 'REJECTED') {
    const code = String(result.error || 'ERR_COMMAND_REJECTED')
    throw Object.assign(new Error(code), { statusCode: code.startsWith('ERR_DEVICE_NOT_FOUND') ? 404 : 422 })
  }

  return { deviceId, mode, commandId: result.commandId, status: result.status }
}
```

A controller can reach the Kernel through either of these clients, and which one it uses decides whose access the Kernel checks:

| Client        | Acts as                         | Use it for                                      |
| ------------- | ------------------------------- | ----------------------------------------------- |
| `req.mdk`     | The signed-in user, and the app | Work done for a request, so the Kernel checks both and the write-command log records the user. For an agent's service account, the Kernel checks the app alone and the log records the agent via the app |
| The client in `plugin/lib/client.js`, from the [app's context][gateway-apps-context] | The app alone, as `app:<name>`  | Work no request owns, such as the setup in `main`. The Kernel does not re-check the signed-in user. |

A thrown `Error('ERR_...')` answers `400`, an integer `statusCode` on the error sets the status, and a Kernel refusal answers `403`:
[how a failure reaches the caller][gateway-apps-errors] has the full mapping and the body shape.

> [!IMPORTANT]
> `sendCommand` returns the Kernel's acceptance, not the command's outcome. A command the Kernel will not queue, such as one for an unknown
> device, a command the device does not declare, or params that break the contract, comes back as `status: 'REJECTED'` rather than a thrown
> error, so a controller that does not raise it answers `200` for a command that never ran. An access refusal is different: `sendCommand` throws
> `ERR_KERNEL_ACTION_FORBIDDEN`, which the Gateway answers as `403`. Read the outcome with `getCommandStatus` when the caller needs it.

[Caching][gateway-apps-caching], [stream routes][gateway-apps-stream-routes], and the [per-route `verb` and `resourceName` fields][gateway-apps-auth]
that let an operator scope who may call a route make up the [rest of the route surface][gateway-apps].

</Step>

<Step>

### Shape the starter UI

#### 4.0 Edit and rebuild `ui-src/`

`mdk create app` scaffolds the UI with the app, so no separate command adds one. `ui-src/` holds one page and one Home panel that render the
summary route, split across the MDK UI layers: the request in `data/summary.ts`, a hook in `hooks/use-summary.ts`, the components in `pages/` and
`components/`, and `index.tsx`, which default-exports `defineMdkApp({ id, displayName, routes, panels })` from `@tetherto/mdk-react-adapter`. The
scaffold builds it into `ui/index.js` and `ui/style.css`. With `--no-install`, `ui/index.js` stays a placeholder that exports no pages, which the gate
flags.

Rebuild after every edit:

```bash
npm run build:ui
```

Or rebuild on each save. The watcher runs until you stop it with Ctrl+C:

```bash
npm run dev:ui
```

These rules keep the module loadable, and the gate checks all but the last:

- The module `id` equals `id` in `mdk-app.yaml`, because the dashboard refuses a package that loads under another app's identity
- The module imports only the packages the dashboard lends it: `react`, `react/jsx-runtime`, `react-dom`, `react-router`, `@tanstack/react-query`,
  `@tetherto/mdk-ui-foundation`, `@tetherto/mdk-react-adapter`, and `@tetherto/mdk-react-devkit`
- The module bundles no copy of React, and the scaffold's Vite config marks those packages external
- Pages reach the app's routes with `useMdkApp().apiUrl('/api/fleet/...')` and never a hardcoded `/apps/fleet/...` URL, because the operator chooses
  the installed name

Commit `ui/` after every rebuild. `mdk add app github:...` runs no build, so an unbuilt `ui/` reaches the consumer as a missing module.
`plugin/types.d.ts` types each route's response once for both halves, as the [UI module contract][gateway-apps-ui-module] describes.

> [!TIP]
> To add pages and panels with a coding agent, `mdk skill add` installs the MDK Developer Skill suite for Cursor or Claude. Its `mdk-ui-component`
> skill covers the module contract, the build, and the data, hook, and component layers.

A routes-only app deletes `ui/` and `ui-src/`. The gate checks the UI only when `ui/` exists, and the dashboard lists an app that ships no UI without
loading anything for it.

> [!CAUTION]
> `ui-src/` also owns the installs behind the scaffold's `lint` and `typecheck:plugin` scripts. If you drop the UI, replace those two scripts,
> change `typecheck` to run only `typecheck:plugin`, and remove `build:ui`, `dev:ui`, and `typecheck:ui` along with `ui-src/`.

</Step>

<Step>

### Unit-test the controllers

#### 5.1 Write the write-controller test

The scaffold ships `test/summary.js`. It stubs `plugin/lib/client.js` through `require.cache`, because the app runtime provides that client.
The name has no `.test` part on purpose: the app's `npm test` runs `node --test`, which runs every file under `test/`, and
the name keeps a Vitest run from the MDK repository root from collecting the template's copy. Tests you add can use
`.test.js`.
`req.mdk` is part of the request itself, so a write controller needs only the client you pass in. `test/set-power-mode.test.js`:

```js
'use strict'

const { test } = require('node:test')
const assert = require('node:assert')

const setPowerMode = require('../plugin/controllers/set-power-mode')

// `req.mdk` is the request's Kernel client, so the test passes its own.
const request = (body, sendCommand) => ({ params: { deviceId: 'rig-0' }, query: {}, headers: {}, body, mdk: { sendCommand } })

test('sends the mode to the device and returns the queued command', async () => {
  let sent
  const sendCommand = async (...args) => { sent = args; return { commandId: 'c1', status: 'QUEUED' } }
  const result = await setPowerMode(request({ mode: 'eco' }, sendCommand))
  assert.deepStrictEqual(sent, ['rig-0', 'setPowerMode', { mode: 'eco' }])
  assert.deepStrictEqual(result, { deviceId: 'rig-0', mode: 'eco', commandId: 'c1', status: 'QUEUED' })
})

test('refuses a mode outside the list before calling the Kernel', async () => {
  const sendCommand = async () => assert.fail('the Kernel must not be called')
  await assert.rejects(setPowerMode(request({ mode: 'turbo' }, sendCommand)), /ERR_INVALID_POWER_MODE/)
})

test('raises a rejected command with the status the caller should see', async () => {
  const sendCommand = async () => ({ status: 'REJECTED', error: 'ERR_DEVICE_NOT_FOUND' })
  await assert.rejects(
    setPowerMode(request({ mode: 'eco' }, sendCommand)),
    (err) => err.message === 'ERR_DEVICE_NOT_FOUND' && err.statusCode === 404
  )
})
```

Cover at minimum a read that answers while the Kernel is down, a write that reaches the client with the right arguments, input validation before any
Kernel call, and a `REJECTED` command raised with the status the caller should see.

#### 5.2 Run the checks

The scaffold's scripts run the tests, the linter, and the type check:

```bash
npm test               # node --test
npm run lint           # oxlint over plugin/, test/ and ui-src/
npm run typecheck      # the controllers (JSDoc under // @ts-check) and the UI against plugin/types.d.ts
```

The type check covers only controllers that start with `// @ts-check`, as the scaffold's `summary.js` does. The
`set-power-mode.js` above has no such line, so it is skipped. To check it, add the line, import the type as `summary.js`
does with `/** @typedef {import('../types').AppRequest} AppRequest */`, and type `req` with a JSDoc `@param {AppRequest} req`;
`req.body` is then `unknown`, so read `mode` through a type guard.

</Step>

<Step>

### Write a README

#### 6.0 Replace the scaffold's README

The scaffold's `README.md` ships in the tarball and is the page an operator reads before installing, so replace it. State the app's setup
requirements, supported capabilities, configuration, permissions, and release information, which the
[contribution guide][contributing-release] asks of every released package.

</Step>

<Step>

### Publish the package

Add a smoke sample and pass the [listing gate][test-an-app-gate] before you publish.

#### 7.1 Check what ships

`mdk validate` checks the directory, not the tarball. List what npm would publish:

```bash
npm pack --dry-run
```

Expected output lists these files, each with its size:

```text
README.md
mdk-app.yaml
package.json
plugin/controllers/set-power-mode.js
plugin/controllers/summary.js
plugin/lib/client.js
plugin/mdk-plugin.json
plugin/types.d.ts
ui/index.js
ui/style.css
```

The list holds `package.json`, the manifest, `plugin/`, `ui/`, and the README, and nothing else. Tests, `ui-src/`, `smoke.config.js`, keys, and `.env`
files do not belong in it.

#### 7.2 Version the release

Set the same `version` in `package.json` and `mdk-app.yaml`, because the gate fails when they differ. A release that
changes `permissions` also needs a release note, because `mdk add app` [stops for the operator on changed permissions][declare-permissions].

#### 7.3 Publish it

Either source works, and an app does not have to reach npm at all. The apps MDK ships install from GitHub.

#### A. Push a tag to GitHub

Commit the release, push it to the app's GitHub repository, and push a `v0.1.0` tag on that commit.

<details>
<summary>Show me</summary>

```bash
git add -A && git commit -m "Release v0.1.0"
git remote add origin git@github.com:your-org/mdk-app-fleet.git
git push -u origin HEAD
git tag v0.1.0 && git push origin v0.1.0
```

</details>

`mdk add app` needs only the tag. Create a GitHub Release on it for the release notes, which is where an operator stopped
by changed permissions looks for them.

#### B. Publish the package to npm

The scaffold writes `"private": true`, and `npm publish` refuses a private package with `EPRIVATE`. Delete that line,
then set the fields npm and your consumers read in `package.json`:

```json
{
  "description": "Fleet overview and power control for MDK sites",
  "repository": { "type": "git", "url": "git+https://github.com/your-org/mdk-app-fleet.git" },
  "publishConfig": { "access": "public" }
}
```

```bash
npm publish
```

`publishConfig.access` makes the scoped package public, and without it you pass `--access public`.
[Install the release from a clean project][test-an-app-install] to see it the way an operator does.

</Step>

<Step>

### Get listed

#### 8.0 Ask for a listing

Publishing makes the app installable, and a listing is a request that maintainers review. Before you ask:

1. Run the [listing gate][test-an-app-gate] on the commit you tag, and keep it in CI. Its exit code is the gate a package is listed
   at, and passing it does not guarantee a listing.
2. Check that the README covers setup requirements, supported capabilities, configuration, permissions, and release information.
3. Propose an entry in the [supported apps reference][supported-apps]
   with your own PR. Include the app's package or repository, purpose, installation instructions, and requested permissions.

> Alternatively, open an [issue][mdk-issues] requesting inclusion.

Maintainers review the proposed addition. The [contribution guide][contributing-list] defines the process.

</Step>

</Steps>

## Conformance checklist

Before calling your app done, confirm what the [listing gate][test-an-app-gate] checks:

- [ ] `mdk validate app --path . --smoke --strict` exits `0` on the commit you tag
- [ ] `id` is your own reverse-DNS id and equals the UI module's `id`
- [ ] `version` is the same in `package.json` and `mdk-app.yaml`
- [ ] `permissions` names Kernel resources with verbs they take, and every route stays within it
- [ ] Every route answers JSON or an `ERR_*` code, including while the Kernel is down
- [ ] No route marked read-only or served as `get` or `list` writes to the Kernel
- [ ] Every route that takes input has a sample in `smoke.config.js`
- [ ] `ui/` parses, bundles no React, and imports only the modules the dashboard lends it
- [ ] `package.json` has no install scripts, and `mdk-app.yaml` has no unknown keys

Then confirm what the gate does not check:

- [ ] `npm pack --dry-run` lists only `package.json`, the manifest, `plugin/`, `ui/`, and the README
- [ ] Published to npm: `package.json` has no `private` field
- [ ] `dependencies` come from the registry, with no `file:`, `workspace:`, or git sources, and no `*` or `latest` ranges
- [ ] `ui/` is rebuilt from `ui-src/` and committed, and CI fails on a stale build
- [ ] Every route declares `safety` and a `description` that states its constraint
- [ ] A write route sends commands through `req.mdk`, raises a `REJECTED` result, and validates its input
- [ ] `permissions` is the least access the routes use, scoped with `resourceNames` where the app targets one device family
- [ ] A [stack run][test-an-app-stack] answers both routes after signing in, and a clean project can
  [install your release][test-an-app-install]
- [ ] The README states setup requirements, supported capabilities, configuration, permissions, and release information

## Troubleshooting

Problems the gate, a live stack or an install reports have their [own troubleshooting][test-an-app-troubleshooting]. Publishing has one of its own:

| Message                   | Fires when                                              | Fix              |
| ------------------------- | ------------------------------------------------------- | ---------------- |
| `npm error code EPRIVATE` | `npm publish` found `"private": true` in `package.json` | Delete the field |

## Next steps

- [Test your app with MDK][test-an-app]: run the listing gate, a live stack, and an install from a clean project
- [Add more to your routes][gateway-apps]: caching, stream routes, per-route access, and the rest of the Gateway apps guide
- [Expose your routes to the operator agent][expose-data]: turn routes into MCP tools with no separate manifest
- [Build the Worker your app reads][build-a-worker]: connect your own hardware so the app has real devices
- [Understand the security boundaries][security-boundaries]: who may call what, and why the Kernel checks the app and the user

## Links

[test-an-app]: test-an-app.md
<!-- docs@tether.io: test-an-app → guides/apps/test-an-app -->

[cli-install-scripts]: ../../reference/command-line/cli.md#build
<!-- docs@tether.io: cli-install-scripts → reference/command-line/cli#build -->

[supported-apps]: ../../reference/apps/supported-apps.md
<!-- docs@tether.io: supported-apps → reference/apps/supported-apps -->

[build-a-worker]: ../workers/build-a-worker.md
<!-- docs@tether.io: build-a-worker → guides/workers/build-a-worker -->

[whats-an-app]: ../../concepts/whats-an-app.md
<!-- docs@tether.io: whats-an-app → concepts/whats-an-app -->

[whats-an-app-anatomy]: ../../concepts/whats-an-app.md#anatomy
<!-- docs@tether.io: whats-an-app-anatomy → concepts/whats-an-app#anatomy -->

[app-template]: ../../../packages/cli/templates/app/README.md
<!-- docs@tether.io: app-template → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/templates/app/README.md -->

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment#why-npm-stays-below-12 -->

[cli-install]: ../cli/install.md
<!-- docs@tether.io: cli-install → guides/cli/run-with-npm -->

[architecture]: ../../concepts/architecture.md
<!-- docs@tether.io: architecture → concepts/architecture -->

[rbac-readme]: ../../../backend/core/rbac/README.md
<!-- docs@tether.io: rbac-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/rbac/README.md -->

[client-query-devices]: ../../../backend/core/client/README.md#querydevices-query-fields-limit---promise-devices-
<!-- docs@tether.io: client-query-devices → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md#querydevices-query-fields-limit---promise-devices- -->

[mvp-site-routes]: ../../../examples/mvp-site/backend/gateway-plugins/site/mdk-plugin.json
<!-- docs@tether.io: mvp-site-routes → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/gateway-plugins/site/mdk-plugin.json -->

[gateway-coercion]: ../../../backend/core/gateway/README.md#request-forwarding
<!-- docs@tether.io: gateway-coercion → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md#request-forwarding -->
[gateway-schema-rules]: ../../../backend/core/gateway/README.md#security-model
<!-- docs@tether.io: gateway-schema-rules → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md#security-model -->

[gateway-apps-errors]: ../gateway/apps.md#how-a-failure-reaches-the-caller
<!-- docs@tether.io: gateway-apps-errors → guides/gateway/apps#how-a-failure-reaches-the-caller -->

[gateway-apps-caching]: ../gateway/apps.md#caching
<!-- docs@tether.io: gateway-apps-caching → guides/gateway/apps#caching -->

[gateway-apps-auth]: ../gateway/apps.md#auth-and-permissions
<!-- docs@tether.io: gateway-apps-auth → guides/gateway/apps#auth-and-permissions -->

[gateway-apps-route-table]: ../gateway/apps.md#21-edit-the-route-table
<!-- docs@tether.io: gateway-apps-route-table → guides/gateway/apps#21-edit-the-route-table -->

[gateway-apps-context]: ../gateway/apps.md#the-apps-context-module
<!-- docs@tether.io: gateway-apps-context → guides/gateway/apps#the-apps-context-module -->

[gateway-apps-stream-routes]: ../gateway/apps.md#stream-routes
<!-- docs@tether.io: gateway-apps-stream-routes → guides/gateway/apps#stream-routes -->

[gateway-apps]: ../gateway/apps.md
<!-- docs@tether.io: gateway-apps → guides/gateway/apps -->

[gateway-apps-ui-module]: ../gateway/apps.md#the-apps-ui-module
<!-- docs@tether.io: gateway-apps-ui-module → guides/gateway/apps#the-apps-ui-module -->

[contributing-release]: ../../../CONTRIBUTING.md#release-your-package
<!-- docs@tether.io: contributing-release → support/community/contributing#release-your-package -->

[test-an-app-gate]: test-an-app.md#check-the-package
<!-- docs@tether.io: test-an-app-gate → guides/apps/test-an-app#check-the-package -->

[declare-permissions]: #declare-the-kernel-access

[test-an-app-install]: test-an-app.md#install-a-release-from-a-clean-project
<!-- docs@tether.io: test-an-app-install → guides/apps/test-an-app#install-a-release-from-a-clean-project -->

[mdk-issues]: https://github.com/tetherto/mdk/issues
<!-- docs@tether.io: external link — preserve URL -->

[contributing-list]: ../../../CONTRIBUTING.md#list-an-app
<!-- docs@tether.io: contributing-list → support/community/contributing#list-an-app -->

[test-an-app-stack]: test-an-app.md#run-the-app-in-a-stack
<!-- docs@tether.io: test-an-app-stack → guides/apps/test-an-app#run-the-app-in-a-stack -->

[test-an-app-troubleshooting]: test-an-app.md#troubleshooting
<!-- docs@tether.io: test-an-app-troubleshooting → guides/apps/test-an-app#troubleshooting -->

[expose-data]: ../agent/expose-data.md
<!-- docs@tether.io: expose-data → guides/agent/expose-data -->

[security-boundaries]: ../../concepts/security-boundaries.md
<!-- docs@tether.io: security-boundaries → concepts/security-boundaries -->

[first-app]: ../../tutorials/build-your-first-app.md
<!-- docs@tether.io: first-app → tutorials/build-your-first-app -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->

[cli-high-risk]: ../../reference/command-line/cli.md#high-risk-app-access
<!-- docs@tether.io: cli-high-risk → reference/command-line/cli#high-risk-app-access -->
