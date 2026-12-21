---
title: Test an app with MDK
description: "Check a third-party app package with the listing gate, run it in a live stack, and install a release"
docs@tether_slug: guides/apps/test-an-app
lastReviewedAt: "1.0.0"
---

## TL;DR

> Run the gate from your app's repository root. The stack steps name their own folders.

- `mdk validate app --path . --smoke --strict` checks the package against a mock Kernel

This guide is for anyone who has built an [app package][build-an-app] in their own repository, and for operators who want to test one before
adding it to a site.

## Overview

An [app's package][whats-an-app-anatomy] is the contract between its routes and the stacks that install it, so test it before you publish or
list it. This page tests at these levels, each closer to an operator's site:

- The listing gate checks the package with a mock Kernel and no stack
- A scratch project runs it beside a mock Worker behind a real Gateway
- A clean project installs a published release the way `mdk add app` does for an operator

The controllers' own [unit tests][build-an-app-unit-tests] live with the package.

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- The [`mdk` CLI installed][cli-install]
- A completed [app package][build-an-app] at the root of its repository, as `mdk create app --flat` scaffolds it
- `curl` and `jq` for the calls to a running stack, and ports `3847` (Gateway) and `3848` (Kernel) free

<Steps>

<Step>

### Check the package

#### 1.1 Add a smoke sample

The gate calls every route, and skips one with a path parameter or required input unless `smoke.config.js` supplies a sample. Under `--strict`,
a skipped route fails the gate. Add `smoke.config.js` at the repository root. For the fleet app:

```js
'use strict'

module.exports = {
  setup: async () => ({
    requests: {
      'fleet.set-power-mode': { params: { deviceId: 'smoke-0' }, body: { mode: 'eco' } }
    }
  })
}
```

<details>
<summary>Fields setup() can return</summary>

`setup()` may return these fields, and `--smoke-config` takes the same object as inline JSON or a `.json` file:

| Field      | Default                                      | Description                           |
| ---------- | -------------------------------------------- | ------------------------------------- |
| `workers`  | One worker `smoke` with one device `smoke-0` | The mock fleet: `[{ workerId, family?, brand?, devices: [{ id, telemetry?, state?, capabilities? }] }]` |
| `requests` | None                                         | A sample `{ params, query, body, headers }` per route id |
| `config`   | None                                         | Operator config laid over the `config` defaults in `mdk-app.yaml` |
| `teardown` | None                                         | Stops whatever `setup()` started |

</details>

#### 1.2 Run the gate

Run the listing gate from the app's repository root. It exits `1` on any problem, so the same command works as a CI gate.
A `--smoke` run exits with its verdict as soon as it has reported, even when the app leaves a socket or a timer open:

```bash
mdk validate app --path . --smoke --strict
```

Expected output for the fleet app from the [build guide][build-an-app]:

```text
✔ fleet (io.your-org.fleet 0.1.0) is a valid app: 2 routes, 2 permission rules, UI; 8 smoke checks passed
```

<details>
<summary>Read the verdict as JSON in CI</summary>

`--json` prints the same verdict as one JSON object, for a CI step to parse:

```bash
mdk validate app --path . --smoke --strict --json
```

Expected output, with your own `name` and `path`:

```json
{"ok":true,"kind":"app","name":"io.your-org.fleet","path":"/home/you/mdk-app-fleet","errors":[],"warnings":[]}
```

</details>

<details>
<summary>What the gate checks, and why a check fails</summary>

The bare command, `mdk validate app --path .`, checks three parts of the package and runs no controller:

- The manifest: `mdk-app.yaml` has the required keys, a reverse-DNS `id`, a semver `version` equal to the one in `package.json`, and `permissions`
  rules that name Kernel resources with verbs they take
- The route table: it follows the Gateway's own loader rules, and every handler resolves inside `plugin/` and compiles
- The built UI, when `ui/` exists: it parses, bundles no React, imports only the modules the dashboard lends it, and exports a contract whose `id`
  matches the manifest

`--smoke` adds a run of the routes. It loads them and `main` through the app runtime's own loader, then calls every route against an in-memory
Kernel that serves a mock fleet and grants the app exactly its declared `permissions`. No Kernel, Gateway, or DHT runs. `--strict` turns every
warning into an error, so a package passes the gate only when it has none. The [CLI reference][cli-validate] documents every flag.

| Smoke check                                      | Fails when | Fix                                            |
| ------------------------------------------------ | ---------- | ---------------------------------------------- |
| Routes load and every handler exports a function | A handler or a module it requires throws, or does not export a function | Run the controller in a unit test and fix the throw |
| `main` runs to completion                  | `main` does not export a function, or rejects, throws, or does not settle within `--timeout` | Make `main` finish, and move long work out of it |
| Each route answers with JSON or an `ERR_*` | The route throws a non-`ERR_*` error, returns a value JSON cannot encode, or hangs | Throw `Error('ERR_...')` and return plain data |
| Each route stays within the permissions in `mdk-app.yaml` | The route makes a Kernel call the declared rules do not grant | Add the access the message names, such as `devices:write` |
| A read-only route makes no Kernel write    | A `get` or `list` route, or one marked `safety: read-only`, sends a command | Stop it writing, or use a write HTTP method and verb with `safety: write` |
| `onReady` callbacks run                    | A callback `main` registered with `onReady` throws or does not settle | Fix the callback the message names |
| `requests['<id>']` names a route in `mdk-plugin.json` | `smoke.config.js` has a sample for a route id the table doesn't declare | Fix the id, or remove the sample |
| Each route answers with JSON or an `ERR_*` while the Kernel is down | The route hangs or crashes once every Kernel call fails with `ERR_MDK_CLIENT_UNAVAILABLE` | Catch the error by its `code`, as `summary.js` does |

</details>

> [!IMPORTANT]
> A stream route cannot pass `--strict` today, because the smoke pass reports `streaming routes are not tested yet` as a skipped route. An app that
> streams installs and runs normally. Say so in your listing request, because the gate cannot clear it.

> [!NOTE]
> The gate calls controllers in isolation and trusts the sample you give it. It does not prove that a Worker exists to answer, which a live stack
> does.

</Step>

<Step>

### Run the app in a stack

#### 2.1 Start a scratch project

A scratch project hosts your app beside a scaffolded Worker. The app stays in its own repository, and the project's `mdk.yaml` points at it by path.
`spec.network.dht` starts a private HyperDHT bootstrap on this machine, so the stack needs no traffic to the public network:

```bash
mkdir ~/fleet-dev && cd ~/fleet-dev
cat > mdk.yaml <<'YAML'
apiVersion: mdk/v1
kind: Stack
metadata:
  name: fleet-dev
spec:
  kernel: { port: 3848 }
  gateway: { port: 3847 }
  network:
    dht: { host: 127.0.0.1 }
  workers: []
  apps:
    - name: fleet
      package: ../mdk-app-fleet
      config: {}
YAML
mdk create worker rig
mdk rbac init --accept-permissions
mdk run
```

> Run the stack steps from `~/fleet-dev`. Runtime: `mdk run`. State goes to `~/fleet-dev/.mdk`, with the Kernel key in
> `.mdk/kernel.key`; delete the folder to reset.

`mdk create worker` scaffolds a Worker with one mock device, `rig-0`. `mdk rbac init` writes the access policy under `spec.rbac`, including the role
`app-fleet` from your manifest. The app's `devices: write` on every device is [high-risk access][cli-high-risk], so the
command lists the request and grants it only with `--accept-permissions`. Expected output ends with:

<!-- mdk-monorepo: the block starts at the ready line on purpose. A "Creating fallback logger" debug line from
@tetherto/svc-facs-logging prints just before it, and engineering may remove that line. -->
```text
✔ gateway listening on http://localhost:3847

Stack running. Press Ctrl+C to stop.
```

#### 2.2 Create a user

Leave the stack running. In a second terminal, create a user:

```bash
cd ~/fleet-dev
mdk user add admin --admin
```

The command prompts for a password twice. In a script, pipe the password in with `--password-stdin` instead. Expected output starts
with:

```text
✔ Created user admin
  mdk.yaml bound admin to admin
```

#### 2.3 Sign in

No route is open, so a call without a token gets `401`:

```bash
curl -s http://localhost:3847/apps/fleet/api/fleet/summary | jq .
```

Expected output:

```json
{
  "statusCode": 401,
  "error": "Unauthorized",
  "message": "ERR_AUTH_UNAUTHORIZED"
}
```

Sign in for an access token:

```bash
TOKEN=$(curl -s -X POST http://localhost:3847/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<password>"}' | jq -er .accessToken)
```

#### 2.4 Call the summary route

Send the token as a bearer token:

```bash
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:3847/apps/fleet/api/fleet/summary | jq .
```

Expected output:

```json
{
  "ok": true,
  "kernelConnected": true,
  "workerCount": 1,
  "deviceCount": 1,
  "workers": [
    {
      "workerId": "rig",
      "devices": 1
    }
  ]
}
```

#### 2.5 Call the write route

The write route reaches the Worker through the Kernel as the signed-in user:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"mode":"eco"}' http://localhost:3847/apps/fleet/api/fleet/devices/rig-0/power-mode | jq .
```

Expected output, with your own `commandId`:

```json
{
  "deviceId": "rig-0",
  "mode": "eco",
  "commandId": "38f4ce92-5a97-4738-b187-c5a5d04982ed",
  "status": "QUEUED"
}
```

#### 2.6 (Optional) Open the dashboard

To see the UI, run `mdk create dashboard` and `mdk run dashboard` in `~/fleet-dev`, as the [first app tutorial][first-app] does, then open the
dashboard at the URL `mdk run dashboard` prints, `http://localhost:3030/` unless that port is taken, and sign in as `admin` with the password
from step 2.2. The dashboard loads each app's built `ui/` from the directory its `spec.apps` entry resolves to, and a path such as
`../mdk-app-fleet` resolves against the project directory, `~/fleet-dev`.

#### 2.7 Stop the stack

Press Ctrl+C in each terminal. Delete `~/fleet-dev` to remove the stack's state, users included.

</Step>

<Step>

### Run the checks in CI

#### 3.0 Add the gate to GitHub Actions

The listing gate belongs in your own CI, next to the unit tests. This GitHub Actions workflow runs the sequence a fresh clone needs. Each Action is
pinned to the commit behind a release tag:

```yaml
name: app
on: [push, pull_request]
permissions:
  contents: read
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # pins v7.0.1
      - uses: actions/setup-node@820762786026740c76f36085b0efc47a31fe5020 # pins v7.0.0
        with:
          node-version: 24
      - run: npm ci
      - run: npm --prefix ui-src ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
      - run: npm run build:ui && git diff --exit-code ui/
      - run: npm install --global @tetherto/mdk-cli
      - run: mdk validate app --path . --smoke --strict
```

> [!IMPORTANT]
> The gate's [stale-UI check][package-checks] compares file modification times, so it catches a `ui/` older than `ui-src/` on your machine and does
> not in a fresh clone. The `build:ui` and `git diff --exit-code ui/` step is what fails CI when you commit a source change without rebuilding.
> Rebuild before you commit.

</Step>

<Step>

### Install a release from a clean project

After you [publish a release][build-an-app-publish], install it the way an operator does.

#### 4.1 Create a clean project

```bash
mkdir ~/fleet-clean && cd ~/fleet-clean
mdk onboard
```

> Run this step from `~/fleet-clean`. Runtime: `mdk run`, with the Kernel key in `.mdk/kernel.key`.

`mdk onboard` is a wizard: it asks the setup questions and writes `mdk.yaml`. Any answers work for the steps below, because the policy it writes
always binds the CLI to an `admin` role.

Install the release from the source you published to.

#### 4.1a Install from GitHub

```bash
mdk add app github:your-org/mdk-app-fleet#v0.1.0
```

Expected output includes:

```text
✔ Added app fleet → @your-org/mdk-app-fleet
  package.json dependency @your-org/mdk-app-fleet pinned to commit <sha>
  mdk.yaml added under spec.apps
  mdk.yaml spec.rbac role app-fleet grants app:fleet the Kernel access it requests
```

#### 4.1b Install from npm

```bash
mdk add app @your-org/mdk-app-fleet@^0.1.0
```

Either way, `mdk add app` installs with `npm install --ignore-scripts --save-exact`, so no install script of your package runs and the exact version
is recorded. A GitHub source is pinned to the commit the lockfile resolved. It then checks the package with the rules of `mdk validate app`, except
that it never runs the app's own code, so there is no smoke pass and no UI contract load, and it writes the `spec.apps` entry only if the package
passes. The gate is stricter than an install, which is why you run it yourself. A refused package leaves `mdk.yaml`, `package.json`, and the lockfile
as they were.

#### 4.2 Run the stack

```bash
mdk run
```

`mdk onboard` bound the CLI to an `admin` role in `spec.rbac`, and `mdk add app` added the app's role beside it, so the Kernel boots with an
administrator. A hand-written `mdk.yaml` that binds none needs `mdk rbac init` first, because `mdk run`
[refuses a policy that lets nobody administer the Kernel][installing].

#### 4.3 Remove the app

To take the app out again, press Ctrl+C to stop the stack, because [`mdk remove app`][cli-remove-app] refuses an app
that is running. Then remove it:

```bash
mdk remove app fleet
```

<details>
<summary>Expected output</summary>

The output includes:

```text
✔ Removed app fleet (@your-org/mdk-app-fleet)
  mdk.yaml removed from spec.apps
  mdk.yaml removed role app-fleet from spec.rbac
  mdk.yaml removed the binding to app-fleet from spec.rbac
  credential deleted
  package.json dependency @your-org/mdk-app-fleet removed
```

</details>

With the stack stopped, the output ends with a `policy` line that says the Kernel is unreachable and applies `spec.rbac`
when it next starts.

`mdk.yaml`, `package.json`, and the lockfile are back as they were before the install, and the app's store under
`.mdk/apps/fleet` stays.

</Step>

</Steps>

## Troubleshooting

### Package checks

`mdk validate app --path .` reports these. A warning does not fail a plain run, and `--strict` turns it into an error:

| Message                     | Level   | Fires when                         | Fix                    |
| --------------------------- | ------- | ---------------------------------- | ---------------------- |
| `"version" <a> does not match package.json version <b>` | Error   | The two versions differ | Set the same `version` in both files |
| `"permissions" is required` | Error   | `mdk-app.yaml` has no `permissions` key | Add the rules the app needs, or `[]` for none |
| `unknown key "<key>" (allowed: ...)` | Error   | `mdk-app.yaml` holds a key outside `id`, `version`, `displayName`, `description`, `permissions`, `config`, and `main` | Remove the key |
| `"id" must be reverse-DNS`  | Error   | `id` is not lowercase reverse-DNS  | Use a form such as `io.your-org.fleet` |
| `"id" com.example.<name> is the scaffold placeholder` | Warning | The id is still the scaffold's default | Set your own id in `mdk-app.yaml` and `ui-src/index.tsx`, then rebuild |
| `route "<id>" handler "<path>" not found` | Error | A handler file is missing | Fix the path, which is relative to `plugin/mdk-plugin.json` |
| `route "<id>" sets permissions, which spec.rbac ignores` | Warning | A route carries a `permissions` field | Delete the field and request access in `mdk-app.yaml` |
| `route "<id>" has no description` | Warning | A route has no `description`, so its API reference and MCP tool lack one | Add a `description` that states the route's constraint |
| `route "<id>" body is optional, so the Gateway wraps it in anyOf with null` | Warning | A route's `requestBody` is not `required` and its schema is a number, integer, string, boolean, or array | Set `requestBody.required: true`, or write `"type": ["<type>", "null"]` in the body schema |
| `pairs a null branch with a number, integer, string, boolean or array one` | Warning | A body schema uses `anyOf` or `oneOf` with null beside a scalar | Write `"type": ["<type>", "null"]` instead |
| `ui/index.js declares id "<a>", but mdk-app.yaml says "<b>"` | Error | The UI module and the manifest disagree | Set one `id` in both, then run `npm run build:ui` |
| `ui/index.js imports "<module>", which the dashboard does not provide` | Error | The built UI imports a package outside the shared list | Bundle that package into the UI build, or drop it |
| `ui/index.js bundles its own copy of React` | Error | The UI build did not leave React external | Keep the shared packages in `rollupOptions.external` |
| `ui/index.js exports no pages and no panels` | Warning | The starter placeholder is still in `ui/` | Run `npm run build:ui` |
| `<file> changed after ui/ was built` | Warning | A file in `ui-src/` is newer than the build | Run `npm run build:ui`, then commit `ui/` |
| `scripts.postinstall does not run when the app is installed` | Warning | `package.json` has `preinstall`, `install`, or `postinstall` | Remove the script and move its work into the build |
| `route '<id>' skipped: it needs input` | Warning | A route has a path parameter or required input and no sample | Add `requests['<id>']` to `smoke.config.js` |
| `route '<id>' skipped: streaming routes are not tested yet` | Warning | The app has a `stream: true` route | None today, because a stream route cannot pass `--strict` |

### Running in a stack

| Response                                       | Fires when                            | Fix                            |
| ---------------------------------------------- | ------------------------------------- | ------------------------------ |
| `401 ERR_AUTH_UNAUTHORIZED`                    | The request has no valid bearer token | Sign in at `POST /auth/login` and send the access token |
| `403 ERR_AUTH_FORBIDDEN`                       | The signed-in user's roles hold no rule for the route's resource and verb | Bind a role that grants it to the user in `spec.rbac` |
| `403 ERR_KERNEL_ACTION_FORBIDDEN: app:<name> may not ...` | The app's role lacks a permission, or the operator narrowed it | Request the access in `permissions`, then widen the role `app-<name>` in `spec.rbac` and run `mdk rbac apply` |
| `400 body… must …`                             | The request fails the route's `parameters` or `requestBody` schema | Fix the request, or the schema |
| `404` on `/apps/<name>/...`                    | The stack does not declare the app, or the path is wrong | Add the app under `spec.apps`, and call the path without a doubled prefix |
| `503 ERR_APP_RUNTIME_UNAVAILABLE: <name>`      | The app's runtime has not published its key yet, or has stopped | Wait for `✔ app <name> ready`, or restart the app |
| `ERR_MDK_CLIENT_UNAVAILABLE` from a controller | The Kernel is unreachable and the controller does not catch the error | Catch it by `err.code` and return a degraded result |

### Installing

| Message                            | Fires when                                     | Fix         |
| ---------------------------------- | ---------------------------------------------- | ----------- |
| `<ref> is not a valid app; mdk.yaml was not changed` | `mdk add app` found package errors, which it lists | Run the gate on that release and fix what it reports |
| A refusal that shows two rule sets | A new release requests different Kernel access | Pass `--accept-permissions` or `--keep-permissions` |
| `spec.rbac binds nobody` or `spec.rbac binds no user, and lets nobody write the policy` from [`mdk run`][cli-run] | `spec.rbac` binds no administrator, as a hand-written `mdk.yaml` can | Run `mdk rbac init`, then `mdk run` |

## Next steps

- [Publish and list your app][build-an-app-publish]: ship the release you tested and request a listing
- [Expose your routes to the operator agent][expose-data]: turn routes into MCP tools with no separate manifest
- [Run the first app tutorial][first-app]: scaffold a Worker, an app, and the dashboard from a clean machine
- [Understand the security boundaries][security-boundaries]: who may call what, and why the Kernel checks the app and the user

## Links

[package-checks]: #package-checks

[installing]: #installing

[cli-run]: ../../reference/command-line/cli.md#mdk-run-target-name
<!-- docs@tether.io: cli-run → reference/command-line/cli#mdk-run-target-name -->

[cli-remove-app]: ../../reference/command-line/cli.md#mdk-remove-app-name
<!-- docs@tether.io: cli-remove-app → reference/command-line/cli#mdk-remove-app-name -->

[build-an-app]: build-an-app.md
<!-- docs@tether.io: build-an-app → guides/apps/build-an-app -->

[whats-an-app-anatomy]: ../../concepts/whats-an-app.md#anatomy
<!-- docs@tether.io: whats-an-app-anatomy → concepts/whats-an-app#anatomy -->

[build-an-app-unit-tests]: build-an-app.md#unit-test-the-controllers
<!-- docs@tether.io: build-an-app-unit-tests → guides/apps/build-an-app#unit-test-the-controllers -->

[build-an-app-publish]: build-an-app.md#publish-the-package
<!-- docs@tether.io: build-an-app-publish → guides/apps/build-an-app#publish-the-package -->

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment#why-npm-stays-below-12 -->

[cli-install]: ../cli/install.md
<!-- docs@tether.io: cli-install → guides/cli/run-with-npm -->

[cli-validate]: ../../reference/command-line/cli.md#mdk-validate-app-name-and-mdk-validate-worker-name
<!-- docs@tether.io: cli-validate → reference/command-line/cli#mdk-validate-app-name-and-mdk-validate-worker-name -->

[first-app]: ../../tutorials/build-your-first-app.md
<!-- docs@tether.io: first-app → tutorials/build-your-first-app -->

[expose-data]: ../agent/expose-data.md
<!-- docs@tether.io: expose-data → guides/agent/expose-data -->

[security-boundaries]: ../../concepts/security-boundaries.md
<!-- docs@tether.io: security-boundaries → concepts/security-boundaries -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->

[cli-high-risk]: ../../reference/command-line/cli.md#high-risk-app-access
<!-- docs@tether.io: cli-high-risk → reference/command-line/cli#high-risk-app-access -->
