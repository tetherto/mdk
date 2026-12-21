---
name: mdk-deployment
description: >
  Set up, run, and maintain an MDK stack on this machine with the mdk CLI: install the CLI, create the stack,
  add published Workers in mock mode and Apps by git ref, run it in the background, stop, restart, upgrade,
  remove an App, check status, and troubleshoot. Use when the task says "set up MDK on this machine", "deploy",
  "run the stack", "start", "stop" or "restart MDK", "upgrade MDK", "install an app", "mdk status", "mdk.yaml",
  or the stack is not healthy.
metadata:
  suite: mdk-developer-skill
  mdk_version: "{{MDK_VERSION}}"
  mdk_cli_range: ">=1.0.0"
license: Apache-2.0
---

# Deploy and run an MDK stack

The `mdk` CLI does the work. This Skill decides the order, asks before anything risky, and proves the result with
`mdk status`. Read flags from `mdk <command> --help`, which always matches the installed CLI. Every other fact lives in
the page the [docs map](references/cli-docs-map.md) links, so read the page instead of guessing.

## Scope

| Request                                                                      | Action                                   |
| ---------------------------------------------------------------------------- | ---------------------------------------- |
| Install the CLI, create a stack, add published Workers and Apps, run it      | This Skill, [workflow A](#a-zero-to-running) |
| Start, stop, restart, status, logs                                           | This Skill, [workflow B](#b-run-stop-and-restart) |
| Upgrade or remove an App, upgrade a Worker                                   | This Skill, [workflow C](#c-apps-and-workers) |
| Upgrade MDK itself                                                           | This Skill, [workflow D](#d-upgrade-mdk) |
| Restart and check a stack after changing its code                            | This Skill, [workflow E](#e-after-a-code-change) |
| Write a Worker or an App, or change its routes                               | Hand off, see [hand-offs](#hand-offs)    |
| Curtail miners, change power or pools, or any other command to real devices  | Decline: out of scope                    |
| Several hosts, or keeping the stack up across a reboot                       | Decline, and link the [docs map](references/cli-docs-map.md) entry |

## Rules for every step

1. Act only through `mdk` commands, the npm installs the docs give, and App configuration files that an installed
   App's README asks for. Aside from that App setup (asking first for `.env` per [ask first](#ask-first), and
   keeping rule 5 for secrets), `mdk.yaml` is the only file you write by hand, and only for a field no `mdk` command
   writes. Never edit `.mdk/`, `node_modules/`, `package.json`, or `package-lock.json`.
2. Check a flag in `mdk <command> --help` before passing it.
3. Stop and restart only with `mdk stop` and `mdk restart`. Never `kill` a process, signal whatever holds a port, or run
   `pm2` yourself: PM2 restarts a process it did not stop.
4. Workers run on their bundled mock. Real devices only when the operator names them and then says yes to the exact
   change: show it, and write nothing (`mdk.yaml` included) before that yes. A device address in the request is not a yes.
5. Never put a password on a command line, in a file, or in your reply, and never print `.env`, `.mdk/credentials/`,
   `.mdk/session.json`, or a token. When the CLI needs a password, the operator types it at the prompt.
6. Ask before every action in [ask first](#ask-first), even when it looks routine.
7. End every deploy, start, restart, and upgrade with the [status check](#status-check).

## Check the machine and the CLI first

Run this Skill's read-only preflight from the project directory, or from where the project will live:

```bash
node <this-skill>/scripts/preflight.mjs --dir .
```

It prints JSON: one entry per check with `ok`, what it found, and the fix. The [preflight reference](references/preflight.md)
explains each check. Report every failed **required** check (`required: true`) with its fix and stop; never work around
one. An optional check (`required: false`: `mdk`, `pm2`, `port`) is handled by the workflow below (`A` installs `mdk`
and `pm2`; `mdk status` checks whether this stack owns the port).

Then compare the installed CLI with this Skill, which ships with CLI `{{MDK_VERSION}}` and supports `>=1.0.0`:

| `mdk --version`                              | Action                                                          |
| -------------------------------------------- | --------------------------------------------------------------- |
| Not installed                                | Workflow A installs it                                          |
| `0.x`                                        | Offer [workflow D](#d-upgrade-mdk). A request only to stop the stack runs `mdk stop` first on `0.15.0` or later; older CLIs lack it. |
| This Skill's MAJOR, up to this Skill's MINOR | Continue                                                        |
| A newer MINOR or MAJOR than this Skill       | Refresh the Skills first with `mdk skill add`, then reload them |

In a project that already has an `mdk.yaml`, run `mdk doctor` next, unless the request is only to stop the stack: `mdk stop`
reads no dependencies, so a broken install never blocks it. `mdk doctor` never contacts the stack and writes nothing. It
checks the environment and that every `@tetherto/mdk-*` package the project installs is in the CLI's MAJOR, apart from the
catalog apps that install from their own repository. Report each failed check with its fix and halt: exit `4` is the
environment, exit `1` a dependency.

## A. Zero to running

1. Install the CLI if it is missing: `npm install -g @tetherto/mdk-cli`, then `mdk --version`.
2. Create the project. With an operator at the terminal, run `mdk onboard`, which asks its own questions and writes
   `spec.network.dht` so the stack runs its own DHT bootstrap. Otherwise create the directory and write the
   [minimal `mdk.yaml`](../../../../../docs/tutorials/see-an-app-serve-data.md#create-a-project) with the stack name and
   Gateway port the operator gave, and nothing else (without `spec.network.dht`, it joins the public HyperDHT; for an
   air-gapped site or blocked outbound UDP, add `spec.network.dht` from the
   [private DHT guide](../../../../../docs/guides/deployment/private-dht.md#b-mdk-run)).
3. Choose the Worker. Unless the request already says, ask: "a published Worker on its mock, or a new Worker?"
   - Published: take its GitHub repo and the commit the [supported Workers catalog](../../../../../backend/workers/docs/supported-workers.md)
     links, then run `mdk add worker github:<owner>/<repo>#<commit>`. If the request names no Worker, show the catalog
     and ask; never choose one yourself. If the output says the Worker has no mock, stop: it needs real device addresses,
     so ask.
   - New: hand off to `mdk-worker`, then come back to step 4.
4. Add the App. Read `permissions` in its `mdk-app.yaml` at the ref you will install, show the operator that access, and
   ask. Then run `mdk add app <source>`. Read the App's README for any configuration files or environment variables it
   needs before starting; write those App config files in the project (never `.mdk/`, `node_modules/`,
   `package.json`, or `package-lock.json`), ask first before editing `.env`, follow rule 5 for secrets, and ask for any
   value you do not have.
5. Ask, then run `mdk rbac init`. It sets up Gateway auth, and `mdk run` refuses to boot a stack nobody may administer.
6. If preflight found no PM2, say why the stack needs it (it keeps running after this session ends), ask, then run
   `npm install -g pm2`.
7. Run `mdk run --detach`. It returns `0` once the stack logs `Stack running.`, or `1` with the end of the log.
8. Run the [status check](#status-check).

Leave signing in a user to the operator: `mdk user add` prompts for a password, and the
[first operator guide](../../../../../docs/guides/security/create-the-first-operator.md) walks through it.

## B. Run, stop, and restart

| Task                    | Command                   | Then                                                                    |
| ----------------------- | ------------------------- | ----------------------------------------------------------------------- |
| Start in the background | `mdk run --detach`        | Status check                                                            |
| Stop                    | `mdk stop`                | `mdk status` exits `5`. Works from any terminal, detached or foreground |
| Restart                 | `mdk restart`             | Status check. A foreground stack: `mdk stop`, then `mdk run --detach`   |
| See what is running     | `mdk status -o json`      | Read `stack.run`                                                        |
| Read the logs           | `.mdk/logs/<process>.log` | Read only; `mdk status` names the process                               |

The [lifecycle reference](references/lifecycle.md) covers a stack someone else started, a stack started component by
component, and Windows.

## C. Apps and Workers

| Task                         | Steps                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| Install an App               | Show the access it requests, ask, `mdk add app <source>`, set up any config files or env vars its README asks for (keeping protected files untouched and asking before `.env`), then `mdk restart` if the stack runs |
| Upgrade an App or a Worker   | Apps match by package without `--name`; Workers match by both name and package, so pass `--name <existing-name>` if the Worker was installed with a custom name (otherwise `mdk add worker` adds a second Worker under the package default). Run `mdk add app` or `mdk add worker` with the newer ref, then `mdk restart` and the status check |
| An App's access changed      | The CLI refuses the upgrade. Show the old and new rules, ask, then repeat it with `--accept-permissions` or `--keep-permissions` |
| Remove an App                | Ask, `mdk stop`, `mdk remove app <name>`, `mdk run --detach`, status check. The CLI refuses a running App |
| Remove a Worker              | No command does this. Say so and change nothing                                                          |

After an upgrade, check the version: an App's is `stack.apps.items[].version` in `mdk status -o json`. `mdk status` does not
report Worker versions, so read the Worker's pinned ref in the project's `package.json`: `mdk.yaml` names only the package.

## D. Upgrade MDK

1. Report the installed version (`mdk --version`), the target (`npm view @tetherto/mdk-cli version`), and link the
   [changelog](../../../../../CHANGELOG.md). If the major version changes, say so and get an explicit yes.
2. Ask, then `mdk stop` if the stack runs.
3. Upgrade the global CLI: `npm install -g @tetherto/mdk-cli@<target>`. If the project's `package.json` lists
   `@tetherto/mdk-cli`, upgrade it there too with `npm install --save-dev @tetherto/mdk-cli@<target>`.
4. Run `mdk --version`, then `mdk doctor`. Exit `4` means the new version needs something the machine lacks; exit `1` names
   each project package still on the old line (`wrong-major`) and its fix. Report it.
5. Refresh the Skills: `mdk skill add`.
6. `mdk run --detach`, then the status check, and confirm the same Workers and Apps are back.

## E. After a code change

When another Skill changed a Worker or an App in this project, `mdk restart` (or `mdk stop`, then `mdk run --detach`), then
the status check. To call an App route, smoke-check it the way [`mdk-app-routes`](../mdk-app-routes/SKILL.md) describes: no
route is open, so the call needs a signed-in user's token. `mdk run dashboard` serves a scaffolded UI, and `mdk run mcp`
is never part of the default stack: start it after the stack is up, because it reuses no Kernel of its own.

## Ask first

| Action                                                                    | Why                                 |
| ------------------------------------------------------------------------- | ----------------------------------- |
| Any Worker change that names a real device address                        | Touches hardware                    |
| Editing an `mdk.yaml` this session did not create, or anything in `.env`  | Production config                   |
| `mdk rbac init`, `mdk rbac apply`, `mdk user add`                         | Gateway auth                        |
| `mdk add app`, and `--accept-permissions` or `--keep-permissions`         | Grants Kernel access                |
| `mdk remove app`                                                          | Removes an App and its access       |
| `npm install -g pm2` or `npm install -g @tetherto/mdk-cli`                | Installs software on the machine    |
| Upgrading MDK                                                             | Restarts the stack on a new version |

A request that already grants an action, such as "set up a mock stack and install this App", counts as the answer for that
action only. It never covers a real device: naming one is not a yes.

## Status check

```bash
mdk status --wait 60 -o json
```

| Exit | Meaning                                                                                | Next                                                       |
| ---- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `0`  | Healthy                                                                                | Report                                                     |
| `4`  | A precondition is not met: Node, npm, an invalid `mdk.yaml`, or packages not installed | Report the failed environment check and its fix            |
| `5`  | The stack is not fully up                                                              | [Troubleshoot](references/troubleshooting.md), then report |

Report from the JSON, never from memory:

- `health`, and how the stack runs (`stack.run.mode` and its process)
- Workers: `stack.workers.registered` of `declared`, and `totalDevices`
- Apps: `stack.apps.running` of `declared` with each name and version

On a failure, quote the CLI's own error and link the doc section the [troubleshooting reference](references/troubleshooting.md)
maps it to. Say what you changed, if anything. Never report success without exit `0`.

## Hand-offs

| Need                                                            | Skill                  |
| --------------------------------------------------------------- | ---------------------- |
| How many Workers, which host tier                               | `mdk-site-sizing`      |
| A new Worker, its contract, or its handlers                     | `mdk-worker`           |
| A Worker's security review                                      | `mdk-worker-security`  |
| A new App package                                               | `mdk-create-app`       |
| An App's routes or controllers                                  | `mdk-app-routes`       |
| An App's security review                                        | `mdk-app-security`     |
| An App's permissions, a `403`, or `ERR_KERNEL_ACTION_FORBIDDEN` | `mdk-app-rbac`         |
| Dashboard pages, panels, widgets                                | `mdk-ui-component`     |
| Auditing packages before publishing                             | `mdk-publish-security` |
| Concepts, architecture, terminology                             | `mdk`                  |
