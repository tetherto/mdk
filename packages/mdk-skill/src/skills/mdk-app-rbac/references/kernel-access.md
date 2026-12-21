# Kernel access an app can request

`permissions` in `mdk-app.yaml` is a list of RBAC rules over the Kernel's own resources. Each rule names resources,
the verbs it allows on them, and optionally `resourceNames` patterns that narrow it to some instances. The vocabulary
is owned by `@tetherto/mdk-rbac` (`backend/core/rbac/lib/vocabulary.js`); this page mirrors it.

## Resources and verbs

| Resource     | Verbs                          | Instance name a rule's `resourceNames` matches     |
| ------------ | ------------------------------ | -------------------------------------------------- |
| `devices`    | `read`, `write`                | `family/brand/worker/device`, e.g. `miner/antminer/antminer-a/AM-001` |
| `workers`    | `list`, `read`, `delete`       | `family/brand/worker` (`list` has no instance)     |
| `commands`   | `read`                         | none: the write-command log                        |
| `actions`    | `read`, `write`, `vote`, `delegate` | none                                          |
| `policy`     | `read`, `write`                | none: the `spec.rbac` in force                     |
| `identities` | `read`, `write`                | none: users and service accounts                   |

A rule with `resourceNames` never matches an action that has no instance (`list`, `commands`, `actions`, `policy`,
`identities`), so scope only `devices` and `workers`. Patterns are glob-like over the `/`-separated name: `*` matches
everything, `miner/*` every miner, `miner/antminer/*` every Antminer, `power-meter/*` every power meter (the family
segment is the contract's `metadata.deviceFamily`, `power-meter`).

## Client method to rule

Every call an app makes through its Kernel client (`config.mdkClient`, or `req.mdk` for the operator) sends one
action, and the Kernel evaluates that action as one resource and verb for each instance it touches. The script
[`derive-permissions.mjs`](../scripts/derive-permissions.mjs) carries this table and finds the calls.

| Client method            | Kernel action           | Needs                | Instance checked                       |
| ------------------------ | ----------------------- | -------------------- | -------------------------------------- |
| `listWorkers()`          | `worker.list`           | `workers: list`, plus `workers: read` for a row's `rpcKey` | the worker, for `rpcKey` only |
| `terminateWorker(id)`    | `worker.terminate`      | `workers: delete`    | the worker                             |
| `getCapabilities(id)`    | `device.capabilities`   | `devices: read`      | the device                             |
| `queryDevices(req)`      | `device.query`          | `devices: read`      | each device; a caller with no `devices: read` rule is refused, and a device it may not read is left out of the result |
| `pullTelemetry(id, q)`   | `telemetry.pull`        | `devices: read`      | the device                             |
| `pullSnapshot({ workers })`, `pullAggregate({ workers, ops })`, `pullWorkerQuery({ workers, type })` | `telemetry.pull` | `devices: read` | every device of each listed Worker |
| `pullState(id)`          | `state.pull`            | `devices: read`      | the device                             |
| `getCommandStatus(cid)`  | `command.status`        | `devices: read`      | the command's target device(s)         |
| `getCommandStatusBatch(cids)` | `command.status-batch` | `devices: read` | every listed command's target device(s) |
| `sendCommand(id, c, p)`  | `command.request`       | `devices: write`     | the device, or every device of a worker-scoped command |
| `sendCommandBatch(ids, c, p)` | `command.request-batch` | `devices: write` | every listed device; one refused device refuses the batch |
| `getCommandLog(q)`       | `command.log`           | `commands: read`     | none                                   |
| `getAction`, `getActionsBatch`, `queryActions` | `action.get`, `action.get-batch`, `action.query` | `actions: read` | none |
| `pushAction`, `pushActionsBatch`, `cancelActionsBatch` | `action.push`, `action.push-batch`, `action.cancel-batch` | `actions: write`, plus `devices: write` on every device the push resolves to | none for the push itself; the device check is per resolved device |
| `voteAction`             | `action.vote`           | `actions: vote`      | none                                   |
| `getRbac()`              | `rbac.get`              | `policy: read`       | none                                   |
| `applyRbac(rbac)`        | `rbac.apply`            | `policy: write`      | none                                   |
| `listUsers`, `listServiceAccounts` | `identity.user.list`, `identity.sa.list` | `identities: read` | none           |
| `upsertUser`, `deleteUser`, `upsertServiceAccount`, `deleteServiceAccount`, `rotateSigningKey` | `identity.*` | `identities: write` | none |

Helpers that first ask the Kernel for the fleet need `workers: list` as well: `getStatus`, `waitForWorkers`,
`waitForDevice`, `getWorkerKey`. `getWorkerKey` needs `workers: read` on the Worker too, or `worker.list` leaves its RPC
key out. It is a registry lookup for correlating a `workerId` with the key the Kernel bound it to, not a way to reach
the Worker; its `null` covers both an unknown Worker and one the caller may not read.

The device check on `telemetry.pull` is made on the device the call addresses, and the Worker answers for that
device: `logs` on the per-device `thing-5m` log, `logs_multi`, `historical_logs`, `list`, `stats` and `thing_config`
return the addressed device's records only; `count`, `config`, `settings` and `ext_data` are Worker-level facts; a
`stat-*` log is the per-tag aggregate over every device carrying the tag, so a rule narrowed with `resourceNames`
bounds which devices the app may address, not whose figures that total holds. To read a Worker's records, call
`pullWorkerQuery({ workers, type, ...params })`, checked on every device of each listed Worker.

## Provisioning a device

Registering, updating or forgetting a device is a `pushAction` whose `action` is `registerThing`, `updateThing` or
`forgetThings`, with the target Worker named in `params[0].workerId`. There is no Worker-direct path: an app reaches a
Worker only through the Kernel.

An app that provisions needs `actions: write` **and** `devices: write`. `updateThing` and `forgetThings` name a device
the registry already knows, so a `devices: write` rule narrowed with `resourceNames` matches them. `registerThing` does
not: the device is not in the registry yet, so it resolves to no instance name, and a rule scoped to instances never
matches a request that names none. An app that registers devices needs an unscoped `devices: write` rule,
which grants write access to every device the policy covers, so request it only where registration is genuinely part
of the app. This is a current limitation: the Kernel knows the target Worker at push time, so a rule scoped to a
Worker (`family/brand/worker`) can follow later; a rule scoped to a device id never can, because the id does not exist
until the Worker has registered the device. Only a Worker whose host injects its own `provisioning` store service serves
`registerThing`: the device kit ships none, and no shipped Worker serves it, since each has a device list fixed when it starts.

`scripts/derive-permissions.mjs` derives `devices: write` for every `pushAction` and `pushActionsBatch`. When the
plugin also names `registerThing` (in the call, in a constant, or in a batch entry), it says to keep that rule
unscoped instead of advising `resourceNames`. It cannot see an action the route reads from the request, so an app
that pushes whatever action its caller names keeps `devices: write` unscoped by hand.

A push that succeeds means the configuration is persisted. The device becomes operational on the next restart of its
Worker, so an app must not treat a successful push as a live device.

## Two identities on one call

A route that calls `req.mdk` sends the app's own token, and the operator's too when the caller was a signed-in user:
`req.mdk` is `withActor(token)` for a user, `withContext({ account, approvedBy })` for a service account (an agent), and
the plain app client otherwise. `approvedBy` is set only when the call came through the MCP server and the agent
reported who approved it; a call through the Gateway has none. A service account calling the route is evaluated as the
app alone; its token only names it in the Kernel's write-command log, via the app.

When both identities travel, the Kernel evaluates both: the app's role must allow the resource and verb, and so must a
role the operator is bound to. Granting the app `devices: write` is not enough for a user whose role only allows the app's routes; bind the user
to a role with the same Kernel rule, or route the call through the app's own client when the app, not the user, is
meant to be the actor.

## Who may call the app

`permissions` says nothing about callers. Who may call the app's routes is a Gateway rule in `spec.rbac`, over the
resource `<app>/<path>` with the verbs `get`, `list`, `create`, `update`, `delete`, bound to users, groups or service
accounts (an agent is a service account):

```yaml
spec:
  rbac:
    roles:
      - name: ops-viewer
        rules:
          - resources: ["ops/*"]
            verbs: [get, list]
    bindings:
      - role: ops-viewer
        subjects: [{ kind: Group, name: ops-team }]
```
