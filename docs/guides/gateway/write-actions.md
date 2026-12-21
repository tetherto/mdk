---
title: Submit and approve write actions
description: Expose approval-gated write actions as Gateway routes, then submit, approve, reject, or cancel them with curl or from a React app.
docs@tether_slug: guides/gateway/write-actions
lastReviewedAt: "1.0.0"
---

## TL;DR

> Run from your project folder (holding `mdk.yaml`). Runtime: `mdk run`. The Kernel key is written to `.mdk/kernel.key`.

- A write runs only when both the app's grant and the operator's own `spec.rbac` rules allow it
- A push stages only on Workers whose `mdk.yaml` `config.writeActions` lists its action; otherwise it ends in `ERR_KERNEL_ACTION_CALLS_EMPTY`
- One account casts one vote: an action that needs two approving votes needs a second operator

## Overview

This guide shows how to expose approval-gated write actions as Gateway routes, then submit, approve, reject, or cancel them
with `curl` or from a React app. MDK ships no React hooks for actions: the app calls its own routes with `useQuery` /
`useMutation`.

## Prerequisites

- A stack that [runs with `mdk run`][run-app]
- A Worker whose published commands include the action, such as the `reboot` of a Worker from `mdk create worker demo-miner`,
  which names its device `demo-miner-0`. The expected outputs assume it is the stack's only Worker: each other Worker
  without `config.writeActions` adds an entry to a push's `errors`
- `curl` and `jq`, to call the routes from a terminal
- If present, your React app is wrapped in [`<MdkProvider apiBaseUrl={...}>`][react-adapter-surface]

The page builds the rest in order: the [Worker's allowlist](#allow-the-action-on-the-worker), the
[actions app](#create-an-actions-app), the [operators' rules](#let-operators-submit-and-approve), and then the calls.

## Allow the action on the Worker

A push stages only on Workers that allowlist its action. Name each command a write may stage, with the approve votes it
needs (1 to 10), under the Worker's [`config.writeActions`][worker-write-actions] in `mdk.yaml`. The rest of the entry stays as
`mdk add worker` wrote it:

```yaml
spec:
  workers:
    - name: demo-miner
      config:
        writeActions:
          reboot: 2
```

Restart the stack with `mdk run` to apply it. Without it, every push to that Worker's devices ends in
`ERR_KERNEL_ACTION_CALLS_EMPTY`. A push's `query` selects devices by `id` or a declared `metadata.<field>`, and every
matched device gets one call: the Worker runs no device-side check before the write is staged.

## Create an actions app

To enable approval-gated writes, create an app that exposes HTTP routes for the write-action workflow. Each route calls the
corresponding method on `req.mdk`, the request's Kernel client. For a signed-in user it acts for that user: the Kernel verifies
their token, checks both the app's grant and the user's own `spec.rbac` rules, and records the user as the voter.

> [!NOTE]
> The paths in the routes table (`/auth/actions*`) are examples. You may use any path structure that fits your app's routing
> pattern. Nothing in MDK declares these routes: your app's route table does, and the HTTP reference generated from it lists them.

### Required routes

| Method   | Example Path                     | Route id                 | `safety`    | `req.mdk` method       | Purpose                                                         |
| -------- | -------------------------------- | ------------------------ | ----------- | ---------------------- | --------------------------------------------------------------- |
| `GET`    | `/auth/actions`                  | `ops-actions.query`      | `read-only` | `queryActions()`       | Query actions in one lifecycle state (voting, ready, executing, or done) |
| `POST`   | `/auth/actions/voting`           | `ops-actions.push`       | `write`     | `pushAction()`         | Submit a single action for approval                             |
| `POST`   | `/auth/actions/voting/batch`     | `ops-actions.push-batch` | `write`     | `pushActionsBatch()`   | Submit multiple actions for approval                            |
| `PUT`    | `/auth/actions/voting/{id}/vote` | `ops-actions.vote`       | `write`     | `voteAction()`         | Cast an approval or rejection vote on an action                 |
| `DELETE` | `/auth/actions/voting/cancel`    | `ops-actions.cancel`     | `write`     | `cancelActionsBatch()` | Cancel pending actions by IDs                                   |

Each route gets its own entry in `plugin/mdk-plugin.json`, as the [manifest](#manifest-mdk-pluginjson) shows, and its own
controller.

### App structure

Start from `mdk create app ops-actions`. Don't name the app `actions`: that is a Kernel resource name, so the CLI won't grant it
anything. Replace the scaffold's summary route, its controller and `test/summary.js`, with one controller per route:

```text
apps/ops-actions/
├── mdk-app.yaml
└── plugin/
    ├── mdk-plugin.json
    └── controllers/
        ├── query.js
        ├── push.js
        ├── push-batch.js
        ├── vote.js
        └── cancel.js
```

### Grant the app

The app's own service account needs Kernel access for actions, or every route answers `403 ERR_KERNEL_ACTION_FORBIDDEN`. Request
it in `mdk-app.yaml`:

```yaml
permissions:
  - resources: [actions]
    verbs: [read, write, vote]
  - resources: [devices]
    verbs: [read, write]
```

Then replace the app's role in `spec.rbac` with the new request:

```bash
mdk add app ops-actions --no-install --accept-permissions
```

<details>
<summary>Expected output, after the rules it grants</summary>

```text
  high-risk: actions: vote; devices: write on *
✔ Updated app ops-actions → ops-actions
  package.json not changed (--no-install)
  mdk.yaml already listed (left as is)
  mdk.yaml spec.rbac role app-ops-actions replaced with what the app now requests
  credential <project>/.mdk/credentials/apps/ops-actions.json (new, private to this instance)
  policy a running Kernel picks it up on mdk rbac apply or its next start
```

</details>

If the Kernel is running, apply the new role to it. Otherwise skip this: the Kernel applies `spec.rbac` when `mdk run` starts it.

```bash
mdk rbac apply
```

<details>
<summary>Expected output, with the Kernel running</summary>

```text
✔ Applied spec.rbac <old> → <new> (<roles> roles, <bindings> bindings)
```

</details>

### Example controller (push.js)

```javascript
'use strict'

module.exports = async function pushAction (req) {
  // req.mdk acts for the user the Gateway verified: Kernel checks their rules and the app's
  const reply = await req.mdk.pushAction({
    query: req.body.query,       // Device query/selector
    action: req.body.action,     // Action name from worker contract
    params: req.body.params,     // Action parameters
    voter: req._info.sub         // Required by the payload; Kernel records the verified user
  })

  // The Kernel refused the request itself, such as an empty action or an invalid query
  if (reply.error) throw new Error(reply.error)

  // Nothing staged: throw the Kernel's ERR_* code first, then each Worker's refusal
  if (reply.id === null) {
    const code = reply.errors.find((e) => e.startsWith('ERR_'))
    throw new Error([code, ...reply.errors.filter((e) => e !== code)].join('; '))
  }

  // Staged: errors names any Worker that failed to answer or has no writeActions, not one the push didn't match
  return { id: reply.id, errors: reply.errors }
}
```

`pushAction` resolves rather than throws when the push is refused. A request the Kernel refuses outright comes back as
`{ error }`. Otherwise `id` is `null` when nothing was staged, and `errors` holds the Kernel's code
([why a push is refused][approval-gated-writes]) and a `<workerId>: <error>` entry for each Worker that failed to answer.
A Worker with no `config.writeActions` is one of those: it answers `ERR_UNKNOWN_ACTION`, so in a stack with other Workers
a staged push still lists them in `errors`. A Worker whose allowlist doesn't name the action, or whose devices don't match
the push, is left out of both, so an empty `errors` doesn't mean every Worker took part. Returned as is, a refused push reaches the caller as `200`. Thrown with the code first, it gets the status the
[controller rule][app-route-errors] gives that code.

### The other controllers

`plugin/controllers/query.js` reads one lifecycle state. `queryActions` answers an object keyed by state, such as
`{ "voting": [...] }`, so the controller returns that state's array:

```javascript
'use strict'

module.exports = async function queryActions (req) {
  // One lifecycle state per request: voting (the default), ready, executing or done. The manifest's `enum`
  // on `state` is what refuses any other value: the Gateway checks it before this controller runs
  const state = req.query.state || 'voting'
  const reply = await req.mdk.queryActions({ queries: [{ type: state }] })
  if (reply.error) throw new Error(reply.error)

  // queryActions answers an object keyed by state, such as { voting: [...] }: return the one array
  return reply[state]
}
```

`plugin/controllers/push-batch.js` answers one `{ id, errors }` per action, in order, with `id` `null` for an action nothing
staged:

```javascript
'use strict'

module.exports = async function pushActionsBatch (req) {
  const replies = await req.mdk.pushActionsBatch({
    batchActionsPayload: req.body.actions, // [{ query, action, params }, ...]
    voter: req._info.sub
  })
  if (replies.error) throw new Error(replies.error)

  // One reply per action, in order: id is null for an action nothing staged
  return replies.map((reply) => ({ id: reply.id, errors: reply.errors }))
}
```

`plugin/controllers/vote.js`:

```javascript
'use strict'

module.exports = async function voteAction (req) {
  // The Kernel records the signed-in user as the voter
  const reply = await req.mdk.voteAction({
    id: req.params.id,
    voter: req._info.sub,
    approve: req.body.approve
  })
  if (reply && reply.error) throw new Error(reply.error)
  return { id: req.params.id, approve: req.body.approve }
}
```

`plugin/controllers/cancel.js` answers `{ id, success }` per action, with an `error` on each one it could not cancel. A
request the Kernel refuses as a whole comes back as one `{ error }`, which the controller throws so the route fails:

```javascript
'use strict'

module.exports = async function cancelActions (req) {
  // Only the user who submitted an action may cancel it
  const reply = await req.mdk.cancelActionsBatch({ ids: req.body.ids, voter: req._info.sub })
  // The Kernel refused the whole request, such as more than 1000 IDs
  if (reply.error) throw new Error(reply.error)
  return reply
}
```

### Manifest (mdk-plugin.json)

<details>
<summary>The complete <code>mdk-plugin.json</code>, one route per controller</summary>

```json
{
  "routeTableVersion": "1",
  "name": "ops-actions",
  "version": "1.0.0",
  "description": "Approval-gated write action APIs",
  "routes": [
    {
      "id": "ops-actions.query",
      "handler": "./controllers/query.js",
      "auth": true,
      "http": {
        "method": "GET",
        "path": "/auth/actions",
        "parameters": [
          {
            "in": "query",
            "name": "state",
            "schema": { "type": "string", "enum": ["voting", "ready", "executing", "done"] }
          }
        ]
      },
      "description": "List the actions in one lifecycle state",
      "safety": "read-only"
    },
    {
      "id": "ops-actions.push",
      "handler": "./controllers/push.js",
      "auth": true,
      "http": {
        "method": "POST",
        "path": "/auth/actions/voting",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": ["query", "action", "params"],
                "properties": {
                  "query": { "type": "object" },
                  "action": { "type": "string" },
                  "params": { "type": "array" }
                }
              }
            }
          }
        }
      },
      "description": "Submit a write action for approval",
      "safety": "write"
    },
    {
      "id": "ops-actions.push-batch",
      "handler": "./controllers/push-batch.js",
      "auth": true,
      "http": {
        "method": "POST",
        "path": "/auth/actions/voting/batch",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": ["actions"],
                "properties": {
                  "actions": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "required": ["query", "action", "params"],
                      "properties": {
                        "query": { "type": "object" },
                        "action": { "type": "string" },
                        "params": { "type": "array" }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      "description": "Submit several write actions for approval",
      "safety": "write"
    },
    {
      "id": "ops-actions.vote",
      "handler": "./controllers/vote.js",
      "auth": true,
      "http": {
        "method": "PUT",
        "path": "/auth/actions/voting/{id}/vote",
        "parameters": [{ "in": "path", "name": "id", "required": true, "schema": { "type": "string" } }],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": ["approve"],
                "properties": { "approve": { "type": "boolean" } }
              }
            }
          }
        }
      },
      "description": "Approve or reject an action",
      "safety": "write"
    },
    {
      "id": "ops-actions.cancel",
      "handler": "./controllers/cancel.js",
      "auth": true,
      "http": {
        "method": "DELETE",
        "path": "/auth/actions/voting/cancel",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": ["ids"],
                "properties": { "ids": { "type": "array", "items": { "type": "string" } } }
              }
            }
          }
        }
      },
      "description": "Cancel actions you submitted",
      "safety": "write"
    }
  ]
}
```

</details>

> [!WARNING]
> These routes stage fleet-changing writes, so grant them narrowly in `spec.rbac`. A write is staged, not executed, until it is
> approved; `"safety": "write"` keeps the route out of `mdk run mcp` unless it runs with `--allow-write`
> ([`safety`][route-table-fields]). [Auth and permissions][app-auth] covers the patterns.

### Mount the app

Declare it in `mdk.yaml`. Your React code and the `curl` calls reach `/auth/actions*` at the Gateway root, so mount the app at
`/` rather than the default `/apps/<name>`:

```yaml
spec:
  apps:
    - name: ops-actions
      package: ops-actions
      mount: /
```

Running it from your own code instead goes through `startGateway({ apps })` and `createAppRuntime()`, as
[starting apps from code][apps-from-code] shows.

> [!WARNING]
> Calls through `config.mdkClient` act as the app alone: the Kernel checks only the app's grant and records the app as the voter.
> Use `req.mdk` for anything a user asked for, so their own `devices: write` and `actions` rules gate the write.

## Let operators submit and approve

Each call passes two checks. The Gateway checks the route's verb on `ops-actions/<path>` (`get` to read the queue, `create` to
submit, `update` to vote, `delete` to cancel), and the Kernel then checks the operator's own `actions: read`, `actions: write`,
and `actions: vote` rules, and `devices: write` on the devices a push targets.
[What a route's `auth` still does][gateway-security-model] is in the Gateway's security model.

Add this role and binding to the `roles` and `bindings` already under `spec.rbac` in `mdk.yaml`:

```yaml
spec:
  rbac:
    roles:
      - name: actions-operator
        rules:
          - resources: [ops-actions/*]
            verbs: [get, create, update, delete]
          - resources: [actions]
            verbs: [read, write, vote]
          - resources: [devices]
            verbs: [write]
            resourceNames: ["device/demo/*"]
    bindings:
      - role: actions-operator
        subjects:
          - kind: User
            name: operator-a
          - kind: User
            name: operator-b
```

Devices are named `family/brand/worker/device` from the Worker's contract ([RBAC vocabulary][rbac-vocabulary]), so
`device/demo/*` covers every device of a Worker whose contract declares `deviceFamily: device` and `brand: DEMO`, as a Worker
from `mdk create worker` does. The binding names two users because one account casts one vote: an action whose allowlist entry
requires two approving votes needs the submitter's vote and one more.

If the Kernel is running, apply the policy with `mdk rbac apply`.

## Run the stack

Start the stack:

```bash
mdk run
```

<details>
<summary>Expected output, once it is up</summary>

```text
✔ kernel ready <key>
Starting app → ops-actions
✔ app ops-actions ready
Starting gateway → :<gateway-port>
✔ gateway listening on http://localhost:<gateway-port>

Stack running. Press Ctrl+C to stop.
```

</details>

In a second terminal, from the same folder, create the operators. Set `OPERATOR_A_PASSWORD` and `OPERATOR_B_PASSWORD` to
passwords of at least twelve characters first:

```bash
echo "$OPERATOR_A_PASSWORD" | mdk user add operator-a --password-stdin
echo "$OPERATOR_B_PASSWORD" | mdk user add operator-b --password-stdin
```

<details>
<summary>Expected output</summary>

```text
✔ Created user operator-a
✔ Created user operator-b
```

</details>

When you finish, Ctrl+C in the first terminal stops the stack.

## Call the routes with curl

The calls in this section go to a Worker that accepts `reboot` with two required votes and has a device with the id
`demo-miner-0`, as the [prerequisites](#prerequisites) describe.

Sign in as both operators with `POST /auth/login`, as [calling a route][call-a-route] shows. Set `GATEWAY` to the Gateway's
address, with the port from `spec.gateway.port`:

```bash
GATEWAY=http://127.0.0.1:3847
login () {
  jq -n --arg u "$1" --arg p "$2" '{username: $u, password: $p}' |
    curl -s -X POST "$GATEWAY/auth/login" -H 'content-type: application/json' -d @- | jq -er .accessToken
}
TOKEN_A=$(login operator-a "$OPERATOR_A_PASSWORD")
TOKEN_B=$(login operator-b "$OPERATOR_B_PASSWORD")
```

It prints nothing when both sign-ins succeed. `jq -e` fails the assignment when one doesn't.

An access token lasts minutes. When a call answers `401`, sign in again.

### Submit and approve

Submit a `reboot` as `operator-a`:

```bash
RESPONSE=$(curl -s -X POST "$GATEWAY/auth/actions/voting" -H "Authorization: Bearer $TOKEN_A" \
  -H 'content-type: application/json' -d '{"query":{"id":"demo-miner-0"},"action":"reboot","params":[]}')
echo "$RESPONSE"
ID=$(echo "$RESPONSE" | jq -er .id)
```

<details>
<summary>Expected output, with your own action id</summary>

```text
{"id":1796901077297,"errors":[]}
```

</details>

Read the voting queue:

```bash
curl -s -H "Authorization: Bearer $TOKEN_A" "$GATEWAY/auth/actions?state=voting" | jq -c '.[] | {id, status, votesPos}'
```

<details>
<summary>Expected output</summary>

```text
{"id":1796901077297,"status":"VOTING","votesPos":["operator-a"]}
```

</details>

The submitter's vote is already counted, so a vote from `operator-a` answers `400 ERR_VOTER_EXISTS`. Approve as `operator-b`:

```bash
curl -s -X PUT "$GATEWAY/auth/actions/voting/$ID/vote" -H "Authorization: Bearer $TOKEN_B" \
  -H 'content-type: application/json' -d '{"approve":true}'
```

<details>
<summary>Expected output</summary>

```text
{"id":"1796901077297","approve":true}
```

</details>

The action moves to `ready` with status `APPROVED`. The Kernel runs approved actions on a 30-second cycle, as normal command
requests, and records the result in `done`:

```bash
sleep 35
curl -s -H "Authorization: Bearer $TOKEN_A" "$GATEWAY/auth/actions?state=done" | jq -c ".[] | select(.id == $ID) | {id, status}"
```

<details>
<summary>Expected output</summary>

```text
{"id":1796901077297,"status":"COMPLETED"}
```

</details>

### Reject

Submit another `reboot` as `operator-a`, then vote against it as `operator-b`:

```bash
RESPONSE=$(curl -s -X POST "$GATEWAY/auth/actions/voting" -H "Authorization: Bearer $TOKEN_A" \
  -H 'content-type: application/json' -d '{"query":{"id":"demo-miner-0"},"action":"reboot","params":[]}')
ID=$(echo "$RESPONSE" | jq -er .id)
curl -s -X PUT "$GATEWAY/auth/actions/voting/$ID/vote" -H "Authorization: Bearer $TOKEN_B" \
  -H 'content-type: application/json' -d '{"approve":false}'
```

<details>
<summary>Expected output</summary>

```text
{"id":"1796901087436","approve":false}
```

</details>

One vote against is enough: the action moves to `done` with status `DENIED`, and never runs.

### Cancel

Submit a third `reboot` as `operator-a`, and cancel it as the same user:

```bash
RESPONSE=$(curl -s -X POST "$GATEWAY/auth/actions/voting" -H "Authorization: Bearer $TOKEN_A" \
  -H 'content-type: application/json' -d '{"query":{"id":"demo-miner-0"},"action":"reboot","params":[]}')
ID=$(echo "$RESPONSE" | jq -er .id)
curl -s -X DELETE "$GATEWAY/auth/actions/voting/cancel" -H "Authorization: Bearer $TOKEN_A" \
  -H 'content-type: application/json' -d "{\"ids\":[\"$ID\"]}"
```

<details>
<summary>Expected output</summary>

```text
[{"id":"1796901087512","success":true}]
```

</details>

A cancelled action also moves to `done` with status `DENIED`, with no vote against it. Only the submitter may cancel: the
same call as `operator-b` answers `200` with `"success":false` and an error that ends in `ERR_CALLER_NOT_CREATOR`.

List the finished actions:

```bash
curl -s -H "Authorization: Bearer $TOKEN_A" "$GATEWAY/auth/actions?state=done" | jq -c '.[] | {id, status, votesNeg}'
```

<details>
<summary>Expected output, one line per action</summary>

```text
{"id":1796901077297,"status":"COMPLETED","votesNeg":[]}
{"id":1796901087436,"status":"DENIED","votesNeg":["operator-b"]}
{"id":1796901087512,"status":"DENIED","votesNeg":[]}
```

</details>

## Call the routes from a React app

Read the queue with `useQuery` and send writes with `useMutation`, both re-exported by
[`@tetherto/mdk-react-adapter`][react-adapter]. Read the configured transport with `getFetcher(queryClient)` and use it for queries and mutations. With
`<MdkProvider auth={auth} fetcher={auth.fetcher}>`, where `auth` is a `passwordAuth()` provider, this transport sends the
access token, refreshes it on `401`, retries the request, and parses the JSON body. Invalidate the queue after each write so the list refreshes:

```tsx
import { useMdkContext, useMutation, useQuery, useQueryClient } from "@tetherto/mdk-react-adapter";
import { getFetcher } from "@tetherto/mdk-ui-foundation";

const QUEUE_KEY = ["actions", "voting"];

type PendingAction = { id: number; status: string; action: string };

function PendingActions() {
  const { apiBaseUrl } = useMdkContext();
  const queryClient = useQueryClient();
  const fetcher = getFetcher(queryClient);
  if (!fetcher) throw new Error("MDK fetcher is not configured");

  const { data: pending = [] } = useQuery({
    queryKey: QUEUE_KEY,
    // query.js returns the array of actions in the state it is asked for. `fetcher` parses the body
    // and returns it as the type you give it, so name that type or `pending` arrives as `unknown`.
    queryFn: () => fetcher<PendingAction[]>(`${apiBaseUrl}/auth/actions?state=voting`),
    refetchInterval: 10_000,
  });

  const vote = useMutation({
    mutationFn: ({ id, approve }: { id: number; approve: boolean }) =>
      fetcher(`${apiBaseUrl}/auth/actions/voting/${id}/vote`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUEUE_KEY }),
  });

  return pending.map((action) => (
    <button key={action.id} type="button" onClick={() => vote.mutate({ id: action.id, approve: true })}>
      Approve {action.action} {action.id}
    </button>
  ));
}
```

Submit (`POST /auth/actions/voting`) and cancel (`DELETE /auth/actions/voting/cancel`) follow the same `useMutation` shape.
Approved actions become command requests once the vote thresholds are met; the item then leaves the voting queue.

For complete mdk-client method signatures and protocol details, see the [mdk-client README][client-readme] and [actions integration tests][actions-test].

## Next steps

- Understand the [approval-gated write architecture][approval-gated-writes], including how approved actions become normal command requests
- Protect your routes with [controller-level auth and permission checks][app-auth]
- Build routes with the [app route table format][apps]: caching and manifest fields
- Run integration coverage: [`backend/tests/integration/tests/actions.test.js`][actions-test]

## Links

[approval-gated-writes]: ../../concepts/control-plane.md#approval-gated-writes
<!-- docs@tether.io: approval-gated-writes → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/control-plane.md#approval-gated-writes -->

[app-auth]: apps.md#auth-and-permissions
<!-- docs@tether.io: app-auth → guides/gateway/apps#auth-and-permissions -->

[call-a-route]: apps.md#call-a-route
<!-- docs@tether.io: call-a-route → guides/gateway/apps#call-a-route -->

[gateway-security-model]: ../../../backend/core/gateway/README.md#security-model
<!-- docs@tether.io: gateway-security-model → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md#security-model -->

[route-table-fields]: ../../../backend/core/app-runtime/docs/route-table-fields.md#fields
<!-- docs@tether.io: route-table-fields → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/app-runtime/docs/route-table-fields.md#fields -->

[worker-write-actions]: ../../../backend/core/mdk-worker/README.md#write-actions
<!-- docs@tether.io: worker-write-actions → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#write-actions -->

[rbac-vocabulary]: ../../../backend/core/rbac/README.md#vocabulary
<!-- docs@tether.io: rbac-vocabulary → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/rbac/README.md#vocabulary -->

[app-route-errors]: ../../../backend/core/gateway/docs/http-api.md#errors-on-every-app-route
<!-- docs@tether.io: app-route-errors → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/docs/http-api.md#errors-on-every-app-route -->

[apps]: apps.md
<!-- docs@tether.io: apps → guides/gateway/apps -->

[apps-from-code]: apps.md#start-apps-from-code
<!-- docs@tether.io: apps-from-code → guides/gateway/apps#start-apps-from-code -->

[run-app]: apps.md#run-it
<!-- docs@tether.io: run-app → guides/gateway/apps#run-it -->

[client-readme]: ../../../backend/core/client/README.md
<!-- docs@tether.io: client-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md -->

[actions-test]: ../../../backend/tests/integration/tests/actions.test.js
<!-- docs@tether.io: actions-test → https://github.com/tetherto/mdk/blob/v1.0.0/backend/tests/integration/tests/actions.test.js -->

[react-adapter]: ../../../ui/packages/react-adapter/README.md
<!-- docs@tether.io: react-adapter → https://github.com/tetherto/mdk/blob/v1.0.0/ui/packages/react-adapter/README.md -->

[react-adapter-surface]: ../../../ui/packages/react-adapter/README.md#surface
<!-- docs@tether.io: react-adapter-surface → https://github.com/tetherto/mdk/blob/v1.0.0/ui/packages/react-adapter/README.md#surface -->
