---
title: Deploy the agent behind the Gateway
description: Mount the conversational operator agent behind the Gateway as a chat API, and drive a session through an approval-gated write
docs@tether_slug: guides/agent/gateway-deployment
lastReviewedAt: "1.0.0"
---

## TL;DR

> Run from your project folder (holding `mdk.yaml`). Runtime: `mdk run`, plus `mdk run mcp` in a second terminal.
> `mdk sa add` writes the agent's private key to `.mdk/credentials/agents/<name>.json`; the Kernel holds only its public key.

- Point `agent.mcp.url` at `mdk run mcp` (the Gateway's port plus 100) and `agent.mcp.credential.file` at the agent's key file;
  without the credential, every session fails with a 401 from the MCP server

## Overview

[`@tetherto/mdk-app-agent`][agent-plugin-readme] mounts [`@tetherto/mdk-agent`][agent-core-readme] behind the Gateway as a chat API.

Enable the app for session, message, and approval routes: every write the agent proposes pauses for an operator's
decision. The agent itself still reaches fleet data the way [any AI agent does][ai-agents-mcp], over an MCP server reachable at
`agent.mcp.url`: the standalone `@tetherto/mdk-mcp` process. Against a stack's `mdk run mcp`, the agent signs in as its own service
account. This app gives a human operator a chat surface to talk to it through.

This is one of [two ways to run the agent][agent-guides-index]. If you've already run it [standalone][run-standalone],
it's the same agent with HTTP on it, not a second product: the same provider, the same MCP client, the same approval gate,
just reached over sessions instead of a REPL.

## Prerequisites

- An MDK project with an `mdk.yaml` ([`mdk onboard`][mdk-onboard]): `mdk run` starts the Gateway in step 1.2
- A model is [served on this machine, or reachable on another][serve-the-model]
- An [MCP tool server][mcp-server] is reachable, so the agent has fleet tools to call. This guide uses `mdk run mcp` in this
  stack, which turns the routes of the stack's apps into tools, so the stack needs an app besides the agent: `mdk create app ops`
  scaffolds one
- If `spec.network.dht.port` in `mdk.yaml` is `49737`, HyperDHT's own default that QVAC also takes, set it to `31737`, the MDK
  default. Otherwise `mdk run` can't start its private DHT bootstrap while `qvac serve` holds the port.
- `jq`, to read the access token out of the sign-in response in step 3

> [!IMPORTANT]
> With `baseURL` set in `config.agent.provider`, the agent dials an already-running model server and starts none.
> Without it, a `qvac` provider starts its own model server, which this guide does not use. [Serving a model locally
> with QVAC][serve-the-model] covers the install, the first-run download, and the flags a lazily loaded model needs.

<details>
<summary>If the agent can't reach its model</summary>

Against a `baseURL` with nothing behind it, `POST /agent/sessions` succeeds anyway, and after a few seconds of retries
the first message's stream returns a single `event: error` saying "the assistant could not reach its model". The Gateway
log names the cause on a `[mdk:agent] model call failed` line, such as `ECONNREFUSED` when nothing listens or
`ENOTFOUND` when the host does not resolve.

</details>

<Steps>

<Step>

### Mount the app

Either:
- [Select it during onboarding](#a-select-it-during-onboarding), or
- [Already have an `mdk.yaml`? Add it by hand](#b-add-it-to-an-existing-mdkyaml)

#### A Select it during onboarding

Run [`mdk onboard`][mdk-onboard] and select [`mdk-app-agent`][agent-plugin-readme] from its app catalog.
`mdk onboard`'s wizard supports creating a compliant `mdk.yaml` from scratch, interactively.
It installs `@tetherto/mdk-app-agent` from [its public repository][agent-plugin-readme] and writes its `spec.apps` entry with `mount: /`.

> [!NOTE]
> The app is not on npm, so onboarding installs it from `github:tetherto/mdk-app-agent` and pins it in `package.json` to
> the exact commit it installed (`github:tetherto/mdk-app-agent#<commit>`), so a later install gets the same code. To
> update the app, run `mdk add app github:tetherto/mdk-app-agent`.

If onboarding warns `Package install skipped`, the app is not installed and `mdk run` stops. Run
`mdk add app github:tetherto/mdk-app-agent` once GitHub is reachable: unlike the `npm install` the warning suggests, it
pins the app as onboarding does.

#### B Add it to an existing `mdk.yaml`

Already have one from a previous onboarding run? Add the app with [`mdk add app`][mdk-add-app], from the project
directory. The app is not on npm, so name its repository:

```bash
mdk add app github:tetherto/mdk-app-agent
```

It installs the app, pins it as onboarding does, and adds it to the `spec.apps` list of your [`mdk.yaml`][mdk-yaml] with
`mount: /`. If the model is served on another machine, add `--no-model`: it skips downloading a model of about 2.5 GB,
which is only for a model the app starts itself, and the `baseURL` config below doesn't use one. Then give that entry the
model provider, the MCP url, and the approval timeout under `config.agent`. This points the agent at this stack's
`mdk run mcp`, on the Gateway's port plus 100:

```yaml
- name: agent
  package: "@tetherto/mdk-app-agent"
  mount: /
  config:
    agent:
      provider: { kind: qvac, model: qwen3-4b, baseURL: http://127.0.0.1:11500/v1 }
      mcp: { url: http://127.0.0.1:3947/mcp }
      approvalTimeoutMs: 120000
```

> [!IMPORTANT]
> Keep `mount: /`. The [agent UI][ui-agent-readme] calls `/agent/sessions…` at the Gateway root; without it the routes live
> under `/apps/agent/agent/sessions…` and the UI gets `404`.

#### 1.2 Run it

Once the `mdk.yaml` names the app, either way, write the access policy before the first run. Onboarding already wrote it, so
after option A this changes nothing:

```bash
mdk rbac init
```

`mdk run` refuses a stack whose `spec.rbac` binds nobody, because the Kernel would boot with nobody able to administer it.
`mdk rbac init` writes the starter policy: an `admin` role, the CLI bound to it, and the Gateway and MCP server bound to
read policy. [Step 4 of the security blueprint][security-policy] covers what it writes and how to change it.

Then run `mdk run`. It starts the app in its own runtime process and the Gateway forwards the agent routes to it.

A stack built for this guide declares no Workers, so the agent's tools answer from an empty fleet. Add Workers, or point
`agent.mcp.url` at another stack's MCP server, to ask about real devices.

> [!IMPORTANT]
> The agent routes are `auth: true`, so each one is checked against `spec.rbac` and needs an access token. A call without one
> answers [`401 ERR_AUTH_UNAUTHORIZED`][app-route-errors]. [Create the first operator][first-operator] with `mdk user add <name> --admin` while
> the stack is running, then sign in at `POST /auth/login` and send the `accessToken` it returns as
> `Authorization: Bearer <token>` ([Gateway security model][gateway-security]).
> A missing [`config.agent`][agent-plugin-config] block
> answers `503 ERR_AGENT_UNAVAILABLE` instead of failing to load.

</Step>

<Step>

### Give the agent a service account

`mdk run mcp` checks every agent against `spec.rbac`, so the agent signs in to it as its own service account. Without one, creating a session
answers `503 ERR_AGENT_UNAVAILABLE: connectMcp: <url> answered 401: that MCP server requires an access token on every call …`. The MCP tool server
on `3101` in the [MVP site example][mvp-site-example], MDK's example mining site in `examples/mvp-site`, takes a fixed token instead, made on its
first start in `.site-data/mcp/token`: against it, skip this step and set `agent.mcp.token` to that token.

#### 2.1 Create the account

With the stack running, from the project directory:

```bash
mdk sa add operator-agent
```

This writes the agent's credential to `.mdk/credentials/agents/operator-agent.json`, readable by you only, and registers
its public key with the running Kernel.

#### 2.2 Grant it the tools it may call

Bind the account to a role in `mdk.yaml`, beside the roles and bindings `mdk rbac init` wrote. An MCP tool generated from
an app route needs the route's resource, `<app>/<path>`, and verb, so this role lets the agent call every read route of
the `ops` app from the prerequisites:

```yaml
spec:
  rbac:
    roles:
      - name: ops-viewer
        rules:
          - resources: [ops/*]
            verbs: [get, list]
    bindings:
      - role: ops-viewer
        subjects:
          - kind: ServiceAccount
            name: operator-agent
```

Apply the policy:

```bash
mdk rbac apply
```

[Connect an AI agent over MCP][connect-over-mcp] covers how a route maps to a resource and a verb.

#### 2.3 Point the agent at the account

After option A, onboarding already wrote `mcp`: check it, and add `strictToolGating` and `capability`. Otherwise, add
the credential under `agent.mcp`, with the stack's Gateway, where the account signs in. The app runs from the project
directory, so the path is relative to it:

```yaml
      config:
        agent:
          provider: { kind: qvac, model: qwen3-4b, baseURL: http://127.0.0.1:11500/v1 }
          mcp:
            url: http://127.0.0.1:3947/mcp
            credential:
              file: .mdk/credentials/agents/operator-agent.json
              gatewayUrl: http://127.0.0.1:3847
          strictToolGating: false
          capability: mid
          approvalTimeoutMs: 120000
```

The agent sends an access token on every MCP request and renews it before it expires. Tools generated from app routes
carry no agent contract, so `strictToolGating: false` with `capability: mid` (or `large`) is what admits them.

> [!NOTE]
> For a quick test, `agent.mcp.token` takes a fixed token from `mdk sa token operator-agent` in place of `credential`. It
> lasts 10 minutes, after which every tool call fails until the app restarts with a new one.

#### 2.4 Restart and start the MCP server

Restart `mdk run` so the app reads its new config, then start the MCP server in a second terminal:

```bash
mdk run mcp    # http://localhost:3947/mcp
```

`mdk run` never starts it. It listens on `spec.mcp.port`, by default the Gateway's port plus 100.

</Step>

<Step>

### Create a session and send a message

Use the port your `mdk.yaml` gave the gateway: `3847` in the example above.

Sign in first. The access token comes back in the response body; every call below carries it.

```bash
TOKEN=$(curl -s -X POST http://localhost:<port>/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"<name>","password":"<password>"}' | jq -r .accessToken)

curl -X POST http://localhost:<port>/agent/sessions \
  -H "Authorization: Bearer $TOKEN"
# {"sessionId":"..."}

curl -N -X POST http://localhost:<port>/agent/sessions/<id>/messages \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"text":"how many devices does each worker run?"}'
```

The response streams as `text/event-stream`. A read-only question ends in `tool_call`, `tool_result`, `token`, and `done`
events, each stamped with the turn's `turnId` and a monotonic `seq`.

</Step>

<Step>

### Approve a write

The agent can only propose a write when a write tool reaches it. `mdk run mcp` withholds every route without
`"safety": "read-only"` unless it starts with `--allow-write` (or `spec.mcp.allowWrite: true`), and the agent's role needs the
write verb on that route, such as `create` for a `POST`.

The `ops` app from the prerequisites has only a read route, so give it a write route to try the approval with. Add this
entry to `routes` in `apps/ops/plugin/mdk-plugin.json`:

```json
{
  "id": "ops.reboot",
  "description": "Stands in for a device command, to try the approval flow.",
  "handler": "./controllers/reboot.js",
  "safety": "write",
  "http": {
    "method": "POST",
    "path": "/api/ops/reboot",
    "requestBody": {
      "required": true,
      "content": {
        "application/json": {
          "schema": {
            "type": "object",
            "properties": { "device": { "type": "string", "description": "The device to reboot." } },
            "required": ["device"]
          }
        }
      }
    }
  }
}
```

Then add its handler, `apps/ops/plugin/controllers/reboot.js`:

```js
module.exports = async () => ({ ok: true })
```

Start the MCP server with write tools:

```bash
mdk run mcp --allow-write
```

Give the agent a role with the `create` verb:

```yaml
      - name: ops-operator
        rules:
          - resources: [ops/*]
            verbs: [get, list, create]
```

Bind the account to that role in place of `ops-viewer`, run `mdk rbac apply`, and restart `mdk run`. The restart ends
the session, so [create a new one](#create-a-session-and-send-a-message), then ask for the write. The agent acts only on
one device you name, and asks which one when you name none:

```bash
curl -N -X POST http://localhost:<port>/agent/sessions/<id>/messages \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"text":"Reboot rig-0."}'
```

The write pauses the turn instead of running it, and the stream sends a `pending_approval` event carrying its
`approvalId`. The stand-in route ignores the device it is given.

<details>
<summary>What the paused stream sends</summary>

```text
event: pending_approval
data: {"type":"pending_approval","name":"ops_reboot","args":{"device":"rig-0"},"turnId":"...","seq":1,"ts":1765281600000,"approvalId":"..."}
```

</details>

Decide it from the paused stream's `approvalId`:

```bash
curl -X POST http://localhost:<port>/agent/sessions/<id>/approvals/<approvalId> \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"approved":true}'
```

Approving resumes the same stream: the tool runs for real, and the turn continues to its `token` and `done` events.

<details>
<summary>What rejecting, a timeout, or disconnecting does</summary>

Rejecting resolves to false, and the write never runs. Letting the approval window (`approvalTimeoutMs`) expire blocks
the write the same way: the `tool_result` reads `(no operator decision — approval expired, not executed)`. Disconnecting
while an approval is pending ends the turn: the write never runs, and the stream sends no `tool_result`.

</details>

<details>
<summary>What the write-command log records</summary>

The Kernel's [write-command log][write-command-log] records the write with the agent's service account as the caller and
the app it called through as `via`. It records an approver only when the agent reports one: a host that answers the
approval through [`@tetherto/mdk-agent`][agent-approval] with `{ approved: true, by: '<operator>' }` has that operator
recorded, as reported, under `approvedBy`. The agent app answers with the signed-in operator as `by`, and `mdk run mcp`
passes it on, so the log names that operator once the agent app runs on `@tetherto/mdk-agent` 1.0.0 or later. The log
names the agent and no approver when the agent app runs on an earlier `@tetherto/mdk-agent` or the Gateway has no
sign-in. The stand-in `ops.reboot` route sends no Kernel command, so it leaves no entry; a route that calls `req.mdk` to
command a device does.

</details>

</Step>

</Steps>

## Troubleshooting

- **Creating a session answers
  `503 ERR_AGENT_UNAVAILABLE: connectMcp: <url> answered 401: … set mcp.credential to the agent's service account`.**
  The MCP server checks agents against `spec.rbac` and the agent sent no token. Give the agent [a service
  account](#give-the-agent-a-service-account) under `agent.mcp.credential`
- **Creating a session answers `503 ERR_AGENT_UNAVAILABLE: createAgent: mcp.credential.file … is unreadable (ENOENT)`.**
  Onboarding writes `agent.mcp.credential`, but the key file appears only once the account exists. Run
  `mdk sa add operator-agent`, or point `file` at the account's key
- **Creating a session answers `503 ERR_AGENT_UNAVAILABLE: ERR_IDENTITY_ASSERTION_INVALID: unknown service account`.** The
  Kernel at `agent.mcp.credential.gatewayUrl` has no such account. Run `mdk sa add <name>` against this stack, and check
  `gatewayUrl` is this stack's Gateway
- **Creating a session answers `503 ERR_AGENT_UNAVAILABLE: … answered 401: its token was refused`.** The token was issued by
  another stack, or `agent.mcp.token` has expired. Point `gatewayUrl` at the Gateway of the stack `mdk run mcp` belongs to,
  or replace the fixed token with `credential`
- **Sessions work and `agent.mcp.credential` is set, but the agent never calls a tool.** `mdk run mcp` lists only the
  tools the account's roles allow, and no rule grants it a route. Bind it to a role in `spec.rbac`, run `mdk rbac apply`,
  then restart `mdk run`: the agent reads its tool list once, when the first session creates it
- **Sessions and messages work, but the agent never calls a tool.** `agent.mcp` (or its `url`) is missing from the
  config — [how to fix it][agent-plugin-troubleshooting] is in the app's troubleshooting entry
- **The agent never calls the tools your app's routes produce.** Under the default `strictToolGating`, the agent admits
  only tools that carry an agent contract, and tools generated from app routes carry none, so it skips them. `mdk-app-agent`
  logs `agent skipped N MCP tool(s)` with each tool and reason when the agent is created. To admit them, set
  `strictToolGating: false` and `capability: mid` (or `large`) under `agent`, for a model strong enough to use tools without a contract
- **The first message's stream returns only `event: error`, saying "the assistant could not reach its model".** Nothing answers at
  `agent.provider.baseURL`; the Gateway log's `[mdk:agent] model call failed` line names the cause, such as `ECONNREFUSED` or
  `ENOTFOUND`. [Serve the model][serve-the-model], or point `baseURL` at a running one, then send the message again
- **Every agent route answers `401`.** No access token on the call, or an expired one. Sign in again at
  `POST /auth/login` and resend with `Authorization: Bearer <token>`
- **The agent routes answer `404`.** The app entry has no `mount: /`, so its routes are served under `/apps/<name>`. Add
  `mount: /` to its `spec.apps` entry
- Every other failure (`503`, `404`, `409`, `400`) maps to a specific cause and fix in
  [the app's error reference][agent-plugin-errors]

## Next steps

- [Read the agent app's route reference][agent-plugin-routes]: session, message, and approval routes, plus the manifest's `setup` fields
- [Get the agent app][supported-apps-availability]: its public repository, and how onboarding installs it
- [Understand the underlying agent][agent-core-readme]: the model and its fleet tools
- [Submit and approve write actions][write-actions] from a React app, for the UI-driven shape of this same approval gate

## Links

[mdk-yaml]: ../../reference/setup/mdk-yaml.md
<!-- docs@tether.io: mdk-yaml → reference/setup/mdk-yaml -->

[first-operator]: ../security/create-the-first-operator.md
<!-- docs@tether.io: first-operator → guides/security/create-the-first-operator -->

[security-policy]: ../security/index.md#step-4-write-the-policy-and-put-identity-in-the-gateway
<!-- docs@tether.io: security-policy → guides/security#step-4-write-the-policy-and-put-identity-in-the-gateway -->

[write-actions]: ../gateway/write-actions.md
<!-- docs@tether.io: write-actions → guides/gateway/write-actions -->

[ai-agents-mcp]: ../../../backend/core/mcp/README.md#ai-agents-and-the-mcp-server
<!-- docs@tether.io: ai-agents-mcp → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mcp/README.md#ai-agents-and-the-mcp-server -->

[agent-plugin-readme]: https://github.com/tetherto/mdk-app-agent
<!-- docs@tether.io: agent-plugin-readme → https://github.com/tetherto/mdk-app-agent -->

[agent-plugin-routes]: https://github.com/tetherto/mdk-app-agent#routes
<!-- docs@tether.io: agent-plugin-routes → https://github.com/tetherto/mdk-app-agent#routes -->

[supported-apps-availability]: ../../reference/apps/supported-apps.md#availability
<!-- docs@tether.io: supported-apps-availability → reference/apps/supported-apps#availability -->

[mdk-onboard]: ../cli/install.md#command-groups
<!-- docs@tether.io: mdk-onboard → guides/cli/run-with-npm#command-groups -->

[mdk-add-app]: ../../reference/command-line/cli.md#mdk-add-app-source-and-mdk-add-worker-source
<!-- docs@tether.io: mdk-add-app → reference/command-line/cli#mdk-add-app-source-and-mdk-add-worker-source -->

[agent-plugin-config]: https://github.com/tetherto/mdk-app-agent#configuration
<!-- docs@tether.io: agent-plugin-config → https://github.com/tetherto/mdk-app-agent#configuration -->

[agent-plugin-troubleshooting]: https://github.com/tetherto/mdk-app-agent#troubleshooting
<!-- docs@tether.io: agent-plugin-troubleshooting → https://github.com/tetherto/mdk-app-agent#troubleshooting -->

[agent-plugin-errors]: https://github.com/tetherto/mdk-app-agent#errors
<!-- docs@tether.io: agent-plugin-errors → https://github.com/tetherto/mdk-app-agent#errors -->

[write-command-log]: ../../../backend/core/kernel/README.md#write-command-log
<!-- docs@tether.io: write-command-log → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#write-command-log -->

[agent-approval]: ../../../backend/core/agent/README.md#approve-a-write-and-say-who-approved-it
<!-- docs@tether.io: agent-approval → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/agent/README.md#approve-a-write-and-say-who-approved-it -->

[agent-core-readme]: ../../../backend/core/agent/README.md
<!-- docs@tether.io: agent-core-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/agent/README.md -->

[serve-the-model]: run-standalone.md#b-run-your-own-model-server
<!-- docs@tether.io: serve-the-model → guides/agent/run-standalone#b-run-your-own-model-server -->

[run-standalone]: run-standalone.md
<!-- docs@tether.io: run-standalone → guides/agent/run-standalone -->

[mvp-site-example]: ../../../examples/mvp-site/README.md
<!-- docs@tether.io: mvp-site-example → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md -->

[connect-over-mcp]: connect-over-mcp.md
<!-- docs@tether.io: connect-over-mcp → guides/agent/connect-over-mcp -->

[mcp-server]: ../../../backend/core/mcp/README.md
<!-- docs@tether.io: mcp-server → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mcp/README.md -->

[ui-agent-readme]: ../../../ui/packages/ui-agent/README.md
<!-- docs@tether.io: ui-agent-readme → https://github.com/tetherto/mdk/blob/v1.0.0/ui/packages/ui-agent/README.md -->

[agent-guides-index]: index.md
<!-- docs@tether.io: agent-guides-index → guides/agent -->

[app-route-errors]: ../../../backend/core/gateway/docs/http-api.md#errors-on-every-app-route
<!-- docs@tether.io: app-route-errors → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/docs/http-api.md#errors-on-every-app-route -->

[gateway-security]: ../../../backend/core/gateway/README.md#security-model
<!-- docs@tether.io: gateway-security → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md#security-model -->
