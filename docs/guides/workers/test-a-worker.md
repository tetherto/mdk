---
title: Test a new Worker
description: Test a third-party Worker package
docs@tether_slug: guides/workers/test-a-worker
lastReviewedAt: "1.0.0"
---

This guide is for users of third-party Worker packages, and for anyone who has integrated their own hardware, firmware,
or data feed with MDK by shipping a [Worker plugin package][build-a-worker].

## TL;DR

- `mdk validate worker --path <worker-package-dir> --smoke` checks the package before you host it

## Overview

Worker packages are the contract between the hardware and the Kernel. Before relying on such a contract, test its
integration. To seed devices and register with the Kernel, host the package on `WorkerRuntimeV2` in a Node.js host process by
pointing it at the Worker plugin package's directory (see [Build a third-party Worker][build-a-worker]). This guide keeps
the host scripts in a directory beside the package, which keeps plugin publication and plugin-only tests independent:

```text
your-worker-repo/               # the Worker plugin package
  mdk-contract.json
  mock/server.js
your-worker-host/               # host scripts and their own package.json
  index.js                      # host module: WorkerRuntimeV2, devices, lifecycle
  run-live.js                   # live Kernel registration and compatibility check
  run-local.js                  # local-directory discovery check
  run-dht.js                    # DHT discovery check
```

The [Install MDK](#install-mdk) step creates `your-worker-host/` beside the package.

To keep the host scripts inside the package instead, put them in a subdirectory such as `host/`, set `WORKER_DIR` to the
package root (`path.resolve(__dirname, "..")`), and require the mock from there (`require("../mock/server")`).

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- A completed [Worker plugin package][build-a-worker], including its bundled mock device
- Comfort with plain async JS — no additional MDK framework knowledge is required beyond what building the package already covered
- [Outbound UDP to the HyperDHT bootstrap nodes][network-requirements]

<Steps>

<Step>

### Check the package

Run the [`mdk` CLI][cli-install] checks against the package directory before you host it, from any folder:
`<worker-package-dir>` is the package's path. Both exit `1` on any
problem, so the same commands work as a CI gate:

```bash
mdk validate worker --path <worker-package-dir>
mdk validate worker --path <worker-package-dir> --smoke
```

The first command reads `package.json` and `mdk-contract.json` without running anything. It checks the contract
against its schema, that names are unique, that number params have valid `min`/`max` bounds, and that every handler
file exists and compiles.

`--smoke` also calls every handler against the package's bundled mock, and needs a device spec: a `smoke.config.js` at the
package root, or one passed with [`--smoke-config`][cli-validate]. `mdk create worker` writes a `smoke.config.js` beside the
mock. A hand-built package copies [the scaffold's smoke config][smoke-config-template] and adapts `setup()` to its own mock.
`setup()` starts the mock and returns these fields:

| Field              | Purpose                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `config`           | Device opts the handlers see, usually the mock's address and port                                           |
| `env`              | Device env the handlers see                                                                                 |
| `pluginConfig`     | Plugin config the handlers see                                                                              |
| `commands`         | Sample params per command name, each run against the mock. Leave out commands that reboot or disconnect a device. |
| `teardown`         | Stops the mock. A `setup()` that returns none fails `--smoke` with `ERR_SMOKE_NO_TEARDOWN`. Only plain device opts (inline JSON, a `.json` file, or a module without `setup`) owe none. |
| `offlineTelemetry` | Telemetry channels served from the Worker's own store, such as a `history` log, that keep answering once the device stops |

While the mock runs, every telemetry channel must return its declared type, and every sample command must succeed. The
param gate must reject each bounded number param just outside its range, and each command handler must itself reject
a value below the `min` of its first bounded param, since a Worker is reachable without the Kernel's gate in front of it.
After `teardown()`, every telemetry channel and sample command must fail with an `ERR_*` error code before the deadline
(`--timeout`, `10000` ms by default), so a stopped device never reports a stale reading. Two kinds of channel are
exempt:

- A `health` channel may report a status other than `OK` instead of failing
- A channel listed in `offlineTelemetry` must still return its declared type

A `--smoke` run exits with its verdict as soon as it has reported, even when the package leaves a socket or a timer open, so a
CI job never waits on it. That exit does not stop a mock `setup()` started as a separate process, such as a simulator binary or
a container, when `teardown()` is missing or times out. Start such a mock so that it ends with its parent process.

</Step>

<Step>

### Install MDK

Create the host folder beside the package, and run every later command from it. When `mdk create worker` scaffolded the
package into `workers/<name>/`, create the folder in `workers/` too, so `../<name>` reaches the package, and replace
`your-worker-repo` with `<name>` in the scripts. Runtime: a host script.
Each script writes its Kernel's state, key included, to a fresh `vendor-worker-…-<pid>` folder under `os.tmpdir()`, so runs
never share state.

Install the packages this guide hosts and calls:

```bash
mkdir your-worker-host && cd your-worker-host
npm install @tetherto/mdk-worker @tetherto/mdk-core @tetherto/mdk-client @tetherto/mdk-identity
```

> [!TIP]
> This installs the newest published release of each package. To test against a specific release, give every package the
> same version and [pin it exactly][pin-exact] with `--save-exact`, for example
> `npm install --save-exact @tetherto/mdk-worker@1.0.0`. Without `--save-exact`, npm saves a `^` range.

`@tetherto/mdk-worker` ships `WorkerRuntimeV2`. `@tetherto/mdk-core` ships `getKernel`, `waitForDiscovery`,
and `shutdown`, used to [register with a live Kernel](#register-directly-with-a-live-kernel), and exposes the local
discovery helpers at `@tetherto/mdk-core/lib/local-discovery`. `@tetherto/mdk-client` ships `createMdkClient` for the
compatibility check. `@tetherto/mdk-identity` ships `generateCredential`, which creates the service-account key that
client [signs in with](#give-the-host-script-an-identity).

</Step>

<Step>

### Write the host module

`your-worker-host/index.js`:

```js
"use strict";

const path = require("path");
const { WorkerRuntimeV2 } = require("@tetherto/mdk-worker");

const WORKER_DIR = path.resolve(__dirname, "../your-worker-repo");

async function startVendorWorker({ workerId, kernelTopic, allowedKeys, seedDevices, storeDir }) {
  const runtime = new WorkerRuntimeV2(WORKER_DIR, {
    workerId,
    kernelTopic: kernelTopic || null,
    allowedKeys,
    storeDir,
    devices: (seedDevices || []).map((d) => ({
      deviceId: d.id,
      config: d.opts,
    })),
  });
  await runtime.start();

  return {
    runtime,
    stop: () => runtime.stop(),
  };
}

module.exports = { startVendorWorker };
```

`WorkerRuntimeV2`'s first argument is the Worker plugin package's own directory, the same one that holds its
`mdk-contract.json` (see [Build a third-party Worker][build-a-worker]); there is no plugin module to `require()`.
Required options are `workerId`, a non-empty `devices` array and `allowedKeys`. Each device's `config` object here becomes the
ambient `opts` its handlers read from `@tetherto/mdk-worker/device`. `kernelTopic` is needed only for DHT discovery.

Worker RPC is **fail-closed**: the runtime answers only the public keys in `allowedKeys` (or added later with
`runtime.allowKey(key)`), and `runtime.start()` throws `ERR_WORKER_ALLOWED_KEYS_REQUIRED` when there are none. The
key to allow is the Kernel's **client** key, `kernel.getClientPublicKey()`, the one it dials Workers with. Each of the
steps that follow gets that key a different way; see [Trust and admission][trust-and-admission] for the full model.

Without a `storeDir` (or `store`), `WorkerRuntimeV2` generates a new RPC keypair on restart, and a Worker whose
contract sets `telemetryPollIntervalMs` throws `ERR_TELEMETRY_STORE_REQUIRED`. The steps in this guide each pass a `storeDir`
under a per-run temporary directory, so every run starts with a new key. A deployment keeps the Worker's identity by reusing
the same `storeDir` across restarts. The host process also owns persistence, sampling loops, retries, secrets, and shutdown.

`WorkerRuntimeV2` also exposes two read accessors for the host process: `getPublicKey()` returns the runtime's RPC
public key (used to register with the Kernel, shown in the next step), and `getDeviceContext(deviceId)` returns a frozen
`{ deviceId, config, services }` for a device that is currently `online`, or `null` otherwise. There is no
`device` key: a directory-loaded plugin has no per-device client object for the host to reach into, since handler
modules bind to their device privately through the ambient context (see [the handlers step][build-a-worker-handlers] of Build a third-party Worker). A host
process that needs to act on a live device drives it the same way a Gateway request would, through
`runtime.handleRequest(...)`, rather than through `getDeviceContext(...).device`.

</Step>

<Step>

### Register directly with a live Kernel

<!-- mdk-monorepo: the Antminer, Whatsminer, and Avalon guides' own-service sections edit this script by name:
vendorMock, onceListening, let mock, seedDevices, "vendor-0", and hashrate_rt. Rename any of them there too. -->

When Kernel and the Worker host share a process, register the runtime's public key directly. The following
host script (save it as `your-worker-host/run-live.js`) proves that Kernel accepted the Worker, that it
reached `READY`, and that telemetry traverses the real client → Kernel → Worker path. It also does what every caller of
a Kernel does: it signs in as a service account that the policy binds to a role, so the Kernel
[accepts its requests](#give-the-host-script-an-identity):

```js
"use strict";

const os = require("os");
const path = require("path");
const {
  getKernel,
  waitForDiscovery,
  shutdown,
} = require("@tetherto/mdk-core");
const { createMdkClient } = require("@tetherto/mdk-client");
const { generateCredential } = require("@tetherto/mdk-identity");
const {
  callerKeyPair,
  trustKernel,
} = require("@tetherto/mdk-core/lib/local-discovery");
const { startVendorWorker } = require("./index");
const vendorMock = require("../your-worker-repo/mock/server");

const ROOT = path.join(os.tmpdir(), `vendor-worker-${process.pid}`);

// The service account this script signs in as, and the policy that says what
// it may do: read devices and list Workers, nothing else. Under `mdk run` the
// same role and binding live in mdk.yaml under spec.rbac.
const HOST_ACCOUNT = "vendor-host";
const HOST_POLICY = {
  enforcement: "deny",
  roles: [
    {
      name: "host-check",
      rules: [
        { resources: ["devices"], verbs: ["read"] },
        { resources: ["workers"], verbs: ["list"] },
      ],
    },
  ],
  bindings: [
    {
      role: "host-check",
      subjects: [{ kind: "ServiceAccount", name: HOST_ACCOUNT }],
    },
  ],
};

function onceListening(mock) {
  if (mock.server.listening) return Promise.resolve();
  return new Promise((resolve) => mock.server.once("listening", resolve));
}

function withTimeout(promise, timeoutMs, code) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(code)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function main() {
  let mock;
  let worker;
  let kernel;
  let client;

  try {
    mock = vendorMock.createServer({
      host: "127.0.0.1",
      port: 9001,
      hashrateThs: 200,
    });
    await onceListening(mock);

    // An Ed25519 key for the service account. The Kernel registers the public
    // key and applies the policy at boot; the private key stays in this process.
    const credential = generateCredential();
    kernel = await getKernel({
      root: ROOT,
      keyFile: false,
      rbac: HOST_POLICY,
      serviceAccounts: [{ name: HOST_ACCOUNT, publicKey: credential.publicKey }],
    });
    worker = await startVendorWorker({
      workerId: "vendor-demo",
      storeDir: path.join(ROOT, "worker"),
      allowedKeys: [kernel.getClientPublicKey()],
      seedDevices: [
        { id: "vendor-0", opts: { host: "127.0.0.1", port: 9001 } },
      ],
    });
    // allowedKeys above already admits only the Kernel's client key, so every device
    // call goes through the Kernel's policy check and write-command log.
    trustKernel(worker.runtime, kernel);

    await kernel.registerWorker(worker.runtime.getPublicKey());
    const workers = await waitForDiscovery(kernel, {
      minWorkers: 1,
      timeoutMs: 30000,
    });
    const ready = workers.find(
      (w) => w.workerId === "vendor-demo" && w.state === "READY",
    );
    if (!ready || !ready.deviceIds.includes("vendor-0")) {
      throw new Error("ERR_WORKER_NOT_READY");
    }

    // The Kernel is fail-closed twice: admit this script's caller key so it may
    // connect, then sign in as the service account host-check is bound to.
    const caller = callerKeyPair(path.join(ROOT, "caller"));
    kernel.allowKey(caller.publicKey);
    client = createMdkClient({
      kernelKey: kernel.getPublicKey(),
      kernelKeyPair: caller,
      kernelCredential: {
        name: HOST_ACCOUNT,
        privateKey: credential.privateKeyPem,
      },
    });
    await client.connect();
    const telemetry = await withTimeout(
      client.pullTelemetry("vendor-0", "metrics"),
      15000,
      "ERR_TELEMETRY_TIMEOUT",
    );
    if (telemetry.error) throw new Error(telemetry.error);
    if (typeof telemetry.metrics?.hashrate_rt !== "number") {
      throw new Error("ERR_TELEMETRY_INVALID");
    }

    console.log(`READY ${ready.workerId}: ${ready.deviceIds.join(", ")}`);
    console.log(`hashrate_rt=${telemetry.metrics.hashrate_rt}`);
  } finally {
    if (client) await client.close();
    if (kernel) await shutdown(kernel);
    if (worker) await worker.stop();
    if (mock) mock.exit();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
```

Run it from `your-worker-host/`:

```bash
node run-live.js
```

Expected output:

```text
READY vendor-demo: vendor-0
hashrate_rt=200
```

A mock that jitters its readings, as the one `mdk create worker` scaffolds does, prints a value within one percent of
`200` instead.

The timeout wrapper bounds the client's wait but cannot cancel the current HRPC request. Always close the client
during shutdown. Device-protocol cancellation is separately owned by the [device client][build-a-worker-client] from Build a third-party Worker.

#### Give the host script an identity

Every request the Kernel serves, other than sign-in, must carry an access token. A client that only knows the Kernel's
key fails on its first call with `ERR_KERNEL_TOKEN_REQUIRED: telemetry.pull needs an access token`. Admitting the
caller's key with `kernel.allowKey()` is not enough: admission lets a key connect, and the token decides what the
caller may do. The script does what a real host does:

1. **Create a credential.** `generateCredential()` returns a new Ed25519 key pair as `{ publicKey, privateKeyPem }`:
   the public key as 32-byte hex, which the Kernel registers, and the private key as PKCS#8 PEM, which only the client
   holds. Nothing is written to disk here; a long-lived host keeps the PEM in a `0600` file, as the
   [`mdk sa add` credential files][cli-service-accounts] do.
2. **Register and bind it.** `getKernel({ rbac, serviceAccounts })` registers the account and applies the
   [policy][rbac-policy] at boot. `serviceAccounts` owns the set: at every boot the Kernel removes any account that is
   not in the list, including one registered out of band while it ran, so add such an account to the list too.
3. **Sign in with it.** `kernelCredential: { name, privateKey }` on [`createMdkClient`][client-credential] signs in on
   first use, sends the access token with every request and renews it before it expires. The token is bound to the
   `kernelKeyPair` the client dials with, so it is refused from any other key.

The same role and binding in `mdk.yaml`:

```yaml
spec:
  rbac:
    enforcement: deny
    roles:
      - name: host-check
        rules:
          - resources: [devices]
            verbs: [read]
          - resources: [workers]
            verbs: [list]
    bindings:
      - role: host-check
        subjects: [{ kind: ServiceAccount, name: vendor-host }]
```

The Kernel checks `telemetry.pull` as `devices: read` on the target device, and `getStatus()` or `waitForWorkers()` as
`workers: list` ([vocabulary][rbac-vocabulary]). A `sendCommand()` from this account is refused with
`ERR_KERNEL_ACTION_FORBIDDEN` until the role also grants `devices: write`. Under `mdk run`, the policy comes from
`spec.rbac` in `mdk.yaml`, and `mdk sa add vendor-host` creates the credential and registers it with the running Kernel
([access policy][cli-access-policy]).

> [!TIP]
> A throwaway test can skip the policy: `grantTestAdmin(kernel)` from `@tetherto/mdk-kernel/testing` registers a
> `test-admin` account bound to every resource and verb, and returns the `{ name, privateKey }` to pass as
> `kernelCredential`. Run `npm install @tetherto/mdk-kernel` first, at the same version as the other packages: the install
> line does not list it. The helper runs only under `NODE_ENV=test`, or with `MDK_ALLOW_TESTING=1` outside a test runner,
> and throws `ERR_KERNEL_TESTING_DISABLED` otherwise.

> [!WARNING]
> `grantTestAdmin` replaces whatever policy the Kernel already had: only other subjects already bound to `test-admin`
> carry over. Point it at a throwaway store, never at a running site, which binds the narrowest role each caller needs.

</Step>

<Step>

### Use local-directory discovery on one machine

When the Worker host and Kernel are separate processes on the same machine, neither `registerWorker()` nor a DHT
topic is needed: the Worker publishes its RPC key to a shared directory and the Kernel picks it up from there. Both sides
default that directory to `<root>/.worker-keys`, so passing the same `root` is the whole configuration. Save this script as
`your-worker-host/run-local.js`:

```js
"use strict";

const os = require("os");
const path = require("path");
const {
  getKernel,
  waitForDiscovery,
  shutdown,
} = require("@tetherto/mdk-core");
const {
  keysDir,
  publishWorkerKey,
  trustedKeysDir,
  trustKeysFromDir,
  waitForKernelKey,
} = require("@tetherto/mdk-core/lib/local-discovery");
const { startVendorWorker } = require("./index");

const ROOT = path.join(os.tmpdir(), `vendor-worker-local-${process.pid}`);

async function main() {
  let worker;
  let trusted;
  let kernel;

  try {
    // Kernel side: publishes its client key to <root>/.trusted-keys.
    kernel = await getKernel({ root: ROOT, keyFile: false, discovery: { mode: "local" } });

    // Worker side: allow the Kernel's published client key and no other key in
    // the dir, and publish the Worker's own RPC key for discovery.
    const trustDir = trustedKeysDir(ROOT);
    worker = await startVendorWorker({
      workerId: "vendor-demo",
      storeDir: path.join(ROOT, "worker"),
      allowedKeys: [await waitForKernelKey(trustDir)],
      seedDevices: [
        { id: "vendor-0", opts: { host: "127.0.0.1", port: 9001 } },
      ],
    });
    trusted = trustKeysFromDir(worker.runtime, trustDir);
    publishWorkerKey(
      keysDir(ROOT),
      "vendor-demo",
      worker.runtime.getPublicKey().toString("hex"),
    );

    const workers = await waitForDiscovery(kernel, {
      minWorkers: 1,
      timeoutMs: 30000,
    });
    const ready = workers.find(
      (w) => w.workerId === "vendor-demo" && w.state === "READY",
    );
    if (!ready) throw new Error("ERR_WORKER_NOT_READY");
    console.log(`READY ${ready.workerId}: ${ready.deviceIds.join(", ")}`);
  } finally {
    if (trusted) trusted.stop();
    if (kernel) await shutdown(kernel);
    if (worker) await worker.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
```

Run it from `your-worker-host/` with `node run-local.js`. Expected output:

```text
READY vendor-demo: vendor-0
```

The two halves are shown in one script here so it runs as a single check, but the mode exists for the split case:
the Kernel process publishes its client key, and the Worker process waits for it (`waitForKernelKey` gives up after
30 seconds with `ERR_KERNEL_CLIENT_KEY_NOT_FOUND`) before it starts and publishes its own key. The Kernel rescans the
worker-keys directory every four seconds on top of watching it, so a Worker whose RPC server is not yet listening is
retried on a later scan.

This check stops at `READY`. A client that reads telemetry from a separate process is admitted through the same
trusted-keys dir and [signs in](#give-the-host-script-an-identity) with its own credential, as in the live-Kernel step.

Pass a `storeDir` to `WorkerRuntimeV2`, at the same path every time, if you restart Workers. The published key is only
stable across restarts when the runtime finds its saved seeds there (see [Write the host module](#write-the-host-module)).
With no store, or a new directory each run as in these examples, every restart looks like a new peer to Kernel, and the
key file is rewritten under the same name with a new key.

> [!IMPORTANT]
> Every process must resolve the same filesystem path, so this mode only covers one machine. Workers on separate
> hosts need DHT discovery, in the next step.

</Step>

<Step>

### Use DHT discovery across processes or hosts

For DHT discovery, generate and securely distribute one 32-byte hex topic. Admission is fail-closed in both
directions, and nothing is shared automatically across hosts: give the Worker the Kernel's client key
(`kernel.getClientPublicKey()`, stable across restarts of the same Kernel `root`) in `allowedKeys`, and give the
Kernel the Worker's RPC key, in `discovery.workerKeys` at start or with `kernel.allowWorkerKey()` later. The Kernel ignores
a Worker whose key it was not given. Do **not** also call `registerWorker()`. Save this script as
`your-worker-host/run-dht.js`:

```js
"use strict";

const crypto = require("crypto");
const os = require("os");
const path = require("path");
const {
  getKernel,
  waitForDiscovery,
  shutdown,
} = require("@tetherto/mdk-core");
const { startVendorWorker } = require("./index");

const ROOT = path.join(os.tmpdir(), `vendor-worker-dht-${process.pid}`);

async function main() {
  const topic = process.env.MDK_TOPIC || crypto.randomBytes(32).toString("hex");
  let worker;
  let kernel;

  try {
    kernel = await getKernel({ root: ROOT, keyFile: false, topic });
    worker = await startVendorWorker({
      workerId: "vendor-demo",
      storeDir: path.join(ROOT, "worker"),
      kernelTopic: topic,
      // On separate hosts, copy this hex key to the Worker host's config.
      allowedKeys: [kernel.getClientPublicKey().toString("hex")],
      seedDevices: [
        { id: "vendor-0", opts: { host: "10.0.0.20", port: 9001 } },
      ],
    });
    kernel.allowWorkerKey(worker.runtime.getPublicKey().toString("hex"));

    const workers = await waitForDiscovery(kernel, {
      minWorkers: 1,
      timeoutMs: 45000,
    });
    const ready = workers.find(
      (w) => w.workerId === "vendor-demo" && w.state === "READY",
    );
    if (!ready) throw new Error("ERR_WORKER_NOT_READY");
    console.log(`READY ${ready.workerId}: ${ready.deviceIds.join(", ")}`);
  } finally {
    if (kernel) await shutdown(kernel);
    if (worker) await worker.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
```

Run it from `your-worker-host/` with `node run-dht.js`. Expected output:

```text
READY vendor-demo: vendor-0
```

The script's device points at `10.0.0.20`, a placeholder for real hardware. If nothing answers there, its telemetry reads
fail, and the run still exits as soon as it prints. Stopping the Worker stops waiting for a read in progress, and the
[Build a Worker][build-a-worker] client passes the read's `signal` to `fetch`, which cancels the request. Use `127.0.0.1`
to try it against the mock.

For separate production processes, each process must install signal handlers and close every handle it owns. DHT
topics enable rendezvous; they are not authentication secrets or command-authorization tokens. See the
[discovery model][discovery-model] for how the three modes compare. A client on another host is
[admitted through `hrpc.allowlist`][trust-and-admission] and [signs in](#give-the-host-script-an-identity) with its own
credential, as in the live-Kernel step.

</Step>

</Steps>

## Troubleshooting

### Runtime construction

`new WorkerRuntimeV2(dir, opts)` runs two phases synchronously: it loads and validates the Worker plugin package at
`dir` first (see [Troubleshooting][build-a-worker-troubleshooting] in Build a third-party Worker for
`ERR_WORKER_DIR_REQUIRED` and the contract/handler errors), then validates `opts`:

| Error                             | Diagnostic and remediation                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `ERR_WORKER_ID_REQUIRED`          | Pass a non-empty string `workerId`                                                                                |
| `ERR_WORKER_ALLOWED_KEYS_REQUIRED` | Thrown by `runtime.start()`: pass the Kernel's client key, and only that key, in `allowedKeys` (Steps 4–6 show where it comes from). `allowAll: true` admits every peer and is for local experiments only |
| `ERR_DEVICES_REQUIRED`            | Pass a non-empty `devices` array, unless this is an intentional provisioning-first host using `allowEmptyDevices` |
| `ERR_DEVICE_ID_MISSING`           | Every device spec needs a non-empty string `deviceId`                                                             |
| `ERR_DEVICE_ID_DUPLICATE: <id>`   | Device IDs must be unique within one runtime                                                                      |
| `ERR_DEVICE_CONFIG_INVALID: <id>` | `config`, when supplied, must be a non-null object                                                                |

`allowEmptyDevices` opts a host into a provisioning-first bootstrap: the runtime constructs with zero devices instead
of throwing `ERR_DEVICES_REQUIRED`, then takes `registerThing` writes (a built-in command, see
[Worker Runtime store services][worker-runtime-store]) that persist new device configs to the store. Those writes
only take effect once the host is stopped and restarted with the provisioned set — there is no hot-add. It is off by
default.

### Startup and discovery

| Symptom                                        | Diagnostic and remediation                                                                            |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `waitForDiscovery()` returns no `READY` Worker | For direct registration, await `runtime.start()` and `kernel.registerWorker(runtime.getPublicKey())`. For DHT, start the Worker first, verify both processes use the same 32-byte hex topic and can reach the DHT network, and that the Worker's RPC key is in Kernel's `discovery.workerKeys` (or admitted with `kernel.allowWorkerKey()`) |
| Worker is present but never `READY`            | Inspect identity and capability failures. Confirm at least one device ID is reported and the contract has valid `metadata` and `capabilities`  |

Every device reports `online` as soon as `runtime.start()` returns; a directory-loaded plugin has no boot-time probe,
so an unreachable device is never a startup symptom (see [Step 5][build-a-worker-verify] of Build a third-party
Worker). If a device is unreachable, look for it at request time instead, in the table below.

### Authorization

The Kernel refuses a caller in two places: at connect, by key, and on every request, by access token. A key it does not
admit gets no reply at all, so the client's channel closes after about 9 seconds. The per-request refusals are thrown as errors with the code in
`err.code`, so a refusal is never mistaken for an empty reply:

| Error                                                         | Diagnostic and remediation                                                                                                                                              |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ERR_MDK_CLIENT_UNAVAILABLE: CHANNEL_CLOSED` on every call, sign-in included | The client's DHT key is not on the Kernel's allowlist, so the connection is dropped without a reply. Pass a `kernelKeyPair` and admit its public key with `kernel.allowKey()`, or publish it to the trusted-keys dir |
| `ERR_KERNEL_TOKEN_REQUIRED: <action> needs an access token`   | The request carried no token. Pass `kernelCredential: { name, privateKey }` to `createMdkClient` ([identity](#give-the-host-script-an-identity)); admission alone grants nothing |
| `ERR_IDENTITY_ASSERTION_INVALID: unknown service account`     | Sign-in named an account the Kernel has not registered. List it in `getKernel({ serviceAccounts })`, or run `mdk sa add <name>` against a running stack             |
| `ERR_IDENTITY_ASSERTION_INVALID: ERR_IDENTITY_TOKEN_SIGNATURE` | The assertion is signed by a key other than the one registered under that name. Use the private key that pairs with the registered public key                          |
| `ERR_KERNEL_TOKEN_INVALID: <code>`                            | The token expired, came from another Kernel's issuer, or is bound to another transport key. The client retries once with a fresh token; if it persists, sign in again |
| `ERR_KERNEL_ACTION_FORBIDDEN: <account> may not <verb> <resource> <instance>` | The token is valid but no rule grants that verb on that instance. Add it to the account's role, then `mdk rbac apply` on a running stack, or restart with the new `rbac` |

### Request time

| Error                              | Diagnostic and remediation                                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| `ERR_DEVICE_NOT_FOUND`             | The request targeted an ID not seeded in this runtime; compare it with the Kernel registry's `deviceIds` |
| `ERR_DEVICE_ID_REQUIRED: <type>`   | A named telemetry pull omitted its target device ID                                                |
| `ERR_DEVICE_ID_REQUIRED`           | A command omitted its target device ID                                                             |
| `ERR_UNKNOWN_QUERY_TYPE: <type>`   | Use `metrics` or the exact `name` of a telemetry entry; the entry's return `type` is not its channel name |
| `ERR_UNKNOWN_COMMAND: <name>`      | Use the exact declared command name and confirm its handler loaded                                 |
| `ERR_UNKNOWN_ACTION: <action>`     | Use a public MDK client helper instead of constructing protocol actions manually                   |
| Command returns `status: 'FAILED'` | Read the stable `ERR_*` value, check validation/cooldown/device logs, and do not retry a timed-out physical write until its actual device state is known |

An unreachable device does not surface as `ERR_DEVICE_UNAVAILABLE` for a directory-loaded plugin: with no `connect()`
probe and no offline state, the failure comes back from inside the handler's own response instead, isolated to the
telemetry channel that touched the network (`{ error: '...' }` under that channel's key in `metrics`, or
`status: 'FAILED'` for a command); see the [directory-loaded plugin model][build-a-worker-verify] in Build a
third-party Worker.

## Next steps

- Understand the [security boundaries][security-boundaries]

See the end-user experience of controlling and monitoring your device via the Worker:

- [Run your Worker with the CLI][cli-run-your-worker]: declare the package in `mdk.yaml`, then `mdk run` boots the stack and
  `mdk run dashboard` shows it, with no app code
- Point [the operator agent][agent-guides] at the same stack to query and command your Workers over MCP
- Build a [minimal dashboard][minimal-dashboard] by hand when the scaffolded app is not enough
- Run the [MVP site example][mvp-site], MDK's example mining site, to see a supervised, multi-Worker fleet

## Links

[smoke-config-template]: ../../../packages/cli/templates/worker/smoke.config.js
<!-- docs@tether.io: smoke-config-template → https://github.com/tetherto/mdk/blob/v1.0.0/packages/cli/templates/worker/smoke.config.js -->

[cli-validate]: ../../reference/command-line/cli.md#mdk-validate-app-name-and-mdk-validate-worker-name
<!-- docs@tether.io: cli-validate → reference/command-line/cli#mdk-validate-app-name-and-mdk-validate-worker-name -->

[pin-exact]: ../../reference/releases.md#where-fixes-ship
<!-- docs@tether.io: pin-exact → reference/releases#where-fixes-ship -->

[cli-install]: ../cli/install.md
<!-- docs@tether.io: cli-install → guides/cli/run-with-npm -->

[cli-run-your-worker]: ../cli/run-your-worker.md
<!-- docs@tether.io: cli-run-your-worker → guides/cli/run-your-worker -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment#why-npm-stays-below-12 -->

[build-a-worker]: build-a-worker.md
<!-- docs@tether.io: build-a-worker → guides/workers/build-a-worker -->

[build-a-worker-troubleshooting]: build-a-worker.md#troubleshooting
<!-- docs@tether.io: build-a-worker-troubleshooting → guides/workers/build-a-worker#troubleshooting -->

[build-a-worker-verify]: build-a-worker.md#verify-the-plugin-loads
<!-- docs@tether.io: build-a-worker-verify → guides/workers/build-a-worker#verify-the-plugin-loads -->

[build-a-worker-handlers]: build-a-worker.md#write-the-telemetry-and-command-handlers
<!-- docs@tether.io: build-a-worker-handlers → guides/workers/build-a-worker#write-the-telemetry-and-command-handlers -->

[build-a-worker-client]: build-a-worker.md#write-the-device-client
<!-- docs@tether.io: build-a-worker-client → guides/workers/build-a-worker#write-the-device-client -->


[discovery-model]: ../../../backend/workers/docs/architecture.md#discovery-model
<!-- docs@tether.io: discovery-model → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/architecture.md#discovery-model -->

[security-boundaries]: ../../concepts/security-boundaries.md
<!-- docs@tether.io: security-boundaries → concepts/security-boundaries -->

[trust-and-admission]: ../../../backend/core/mdk/README.md#trust-and-admission
<!-- docs@tether.io: trust-and-admission → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/README.md#trust-and-admission -->

[client-credential]: ../../../backend/core/client/README.md#createmdkclientconfig-opts--auto-connecting-client
<!-- docs@tether.io: client-credential → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md#createmdkclientconfig-opts--auto-connecting-client -->

[cli-access-policy]: ../../reference/command-line/cli.md#mdk-rbac
<!-- docs@tether.io: cli-access-policy → reference/command-line/cli#mdk-rbac -->

[cli-service-accounts]: ../../reference/command-line/cli.md#mdk-serviceaccount
<!-- docs@tether.io: cli-service-accounts → reference/command-line/cli#mdk-serviceaccount -->

[rbac-policy]: ../../../backend/core/rbac/README.md#policy
<!-- docs@tether.io: rbac-policy → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/rbac/README.md#policy -->

[rbac-vocabulary]: ../../../backend/core/rbac/README.md#vocabulary
<!-- docs@tether.io: rbac-vocabulary → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/rbac/README.md#vocabulary -->

[worker-runtime-store]: ../../../backend/core/mdk-worker/README.md#store-services
<!-- docs@tether.io: worker-runtime-store → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#store-services -->

[minimal-dashboard]: ../../tutorials/build-a-dashboard.md
<!-- docs@tether.io: minimal-dashboard → tutorials/build-a-dashboard -->

[mvp-site]: ../../../examples/mvp-site/README.md
<!-- docs@tether.io: mvp-site → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md -->

[agent-guides]: ../agent/index.md
<!-- docs@tether.io: agent-guides → guides/agent -->

[network-requirements]: ../../reference/setup/environment.md#requirements
<!-- docs@tether.io: network-requirements → reference/setup/environment#requirements -->
