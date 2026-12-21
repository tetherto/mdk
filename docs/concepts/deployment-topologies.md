---
title: Deployment topologies
description: How to run MDK as a single process, as local same-machine services, or as distributed microservices, and the footprint vs. isolation trade-off
lastReviewedAt: "1.0.0"
---

## Overview

This page explains the supported deployment shapes and when to pick each. MDK's runtime pieces (the [Kernel][architecture], the Gateway, and one or
more Workers) can run together in a single process or be split across several. This is a **packaging and operations** choice, and it's
independent of how MDK [scales logically][scaling] (adding Workers, adding sites).

> [!NOTE]
> If Kernel, Worker, manager, or thing are unfamiliar, read the [MDK terms][glossary] first.

## Connection model

Before choosing a shape, it helps to understand which component initiates each connection, because that drives the transport and
discovery configuration:

- [Each app runtime dials Kernel][gateway-kernel-connection] for device traffic: whoever connects is the active side
- [Kernel discovers Workers][worker-communication] and initiates every RPC call (including all telemetry pulls and commands)
- Workers are passive: while they do participate in DHT networking to make themselves reachable, they only answer requests and
  never push telemetry

## Discovery vs. transport

The [discovery, connection, permission, and request model][worker-communication] separates learning a Worker's key from reaching it
and being allowed to call it. Choosing a deployment shape changes how Kernel learns the key. It does not change the transport:
every hop uses [HRPC][hrpc-glossary] over HyperDHT.

A bootstrap node is an initial contact that helps a HyperDHT node join the network. HyperDHT uses public bootstrap nodes by default;
every component also accepts a private bootstrap list and a `dhtHost` bind interface, through its options, the `MDK_DHT_BOOTSTRAP`
and `MDK_DHT_HOST` service variables, or `spec.network.dht` in `mdk.yaml`. Learning a Worker's key locally does not remove this
transport dependency, so even a same-process deployment needs reachable bootstrap nodes. Bootstrap nodes help with connectivity; they
do not grant permission to call a Worker. The [local and air-gapped profile][private-dht] runs a private bootstrap and keeps every
process off the public network.

Every shape needs UDP access to its configured bootstrap nodes, public or private. The [network checks][network-checks] cover the
symptoms when that access is blocked.

| Shape          | How Kernel learns the Worker key                           | Transport            | Network reach the transport needs                   |
| -------------- | ---------------------------------------------------------- | -------------------- | --------------------------------------------------- |
| Single process | In-process registration with `kernel.registerWorker()`     | HRPC over HyperDHT   | Outbound UDP to the bootstrap nodes, public or private |
| Local          | A shared directory on one machine, `<root>/.worker-keys`   | HRPC over HyperDHT   | Outbound UDP to the bootstrap nodes, public or private |
| Microservices  | A HyperDHT topic the Kernel and every Worker join          | HRPC over HyperDHT   | Outbound UDP to the bootstrap nodes, public or private, and peer reachability between hosts |

There is no host and port transport to fall back to. The only transport choices are which bootstrap list the DHT node uses, which
interface it binds, and which discovery mode supplies the keys. `mdk run` always uses local or in-process discovery; a stack that needs the DHT topic runs
[`worker.js`][worker-entry] or its own process script under a supervisor.

What you run the stack with decides the shape, and so whether a topic is involved:

| You run the stack with           | Shape                   | How Kernel learns the Worker key    | Shared topic | Who admits the Worker |
| -------------------------------- | ----------------------- | ----------------------------------- | ------------ | --------------------- |
| `mdk run`                        | Single process or local | `mdk run` registers each Worker it hosts in process; a Worker started on its own with `mdk run worker <name>` publishes its key to the project's key folder | No | `mdk run`, for the Workers `mdk.yaml` lists |
| One script that hosts the Kernel and the Worker | Single process | The script calls `kernel.registerWorker()` | No | Your script |
| `startServices`, or `worker.js` per service | Microservices | The DHT topic | Yes | The Kernel, from `discovery.workerKeys`, or every Worker on the topic with `allowAnyWorker: true` for local development |

With a topic, the Kernel and the Workers read it from the same file, `~/.mdk/.dht-topic` unless told otherwise, so whichever
starts first has to leave it there for the other. A Worker writes the file when it is absent, but `getKernel()` does not: a
Kernel that starts first makes a topic it keeps only in memory, and no Worker finds it. To start the Kernel first, write the
file before it boots, as the [`pm2-services` example's `kernel.js`][pm2-services-kernel] does.

## Shapes

### Single process

```mermaid
flowchart LR
  classDef mdk fill:#F7931A,stroke:#1A1A1A,color:#1A1A1A
  sApp["Gateway"]:::mdk -->|"HRPC"| sKernel["Kernel"]:::mdk
  sKernel -.->|"in-process registration"| sW1["Worker A"]:::mdk
  sKernel -.->|"in-process registration"| sW2["Worker B"]:::mdk
```

*Solid arrow: active connection initiated by the source. Dashed arrow: how Kernel learns the Worker key. Every arrow carries HRPC once connected.*

Kernel, the Gateway, and every Worker run inside one Node.js heap and event loop. Lowest footprint, simplest to start, nothing external to supervise.

### Local

```mermaid
flowchart LR
  classDef mdk fill:#F7931A,stroke:#1A1A1A,color:#1A1A1A
  lApp["Gateway"]:::mdk -->|"HRPC"| lKernel["Kernel"]:::mdk
  lKernel -.->|"shared-directory discovery"| lW1["Worker A"]:::mdk
  lKernel -.->|"shared-directory discovery"| lW2["Worker B"]:::mdk
```

*Solid arrow: active connection initiated by the source. Dashed arrow: how Kernel learns the Worker key. Every arrow carries HRPC once connected.*

Each service runs as its own OS process on the same machine. Kernel discovers Workers through a shared directory, so no DHT topic is
configured; the HRPC transport still runs over HyperDHT. The [supervised-services site guide][multi-how-to] demonstrates this as its default mode.

### Microservices

```mermaid
flowchart LR
  classDef mdk fill:#F7931A,stroke:#1A1A1A,color:#1A1A1A
  mApp["Gateway (host 1)"]:::mdk -->|"HRPC"| mKernel["Kernel (host 2)"]:::mdk
  mKernel -.->|"DHT-topic discovery"| mW1["Worker A (host 3)"]:::mdk
  mKernel -.->|"DHT-topic discovery"| mW2["Worker B (host N)"]:::mdk
```

*Solid arrow: active connection initiated by the source. Dashed arrow: how Kernel learns the Worker key. Every arrow carries HRPC once connected.*

Each service runs as its own OS process or container, potentially on separate hosts, supervised by pm2 or another supervisor and discovered over a
DHT topic. The same guide's example switches to this shape by setting its `discovery` config field to `"dht"`.

## The trade-off

Pick **single-process** when:

- You are developing locally, running demos, or want a self-contained site for tests
- Footprint matters more than isolation (minimal or embedded deployments)
- You do not need supervisor-managed restarts

Pick **local** when:

- All services run on one machine
- You want independent process restarts
- You want process isolation without managing a discovery topic and Worker key list

Pick **microservices** when:

- You want to allocate resources per service: CPU and memory limits per process or container
- Workers run on separate hosts from Kernel or the Gateway
- You are orchestrating many Workers across one or more hosts

### When DHT discovery earns its keep

DHT-topic discovery is the only mode that spans hosts, and it pays for itself when the site has any of these properties:

- Services move: a Worker that a scheduler restarts on another host, or a container that gets a new address, is found again
  through the topic with no config change
- Hosts have no DNS or static IPs: peers are addressed by public key, so nothing refers to an address that can change
- Identity must survive an IP change: a Worker with a persisted `storeDir` keeps the same key across restarts and moves, so the
  Kernel allowlist and the Worker allowlist stay valid
- Many Workers across many hosts: one topic replaces per-host key exchange

A topic is a rendezvous address, not a credential. Pair DHT mode with `discovery.workerKeys` on Kernel and `allowedKeys` on every
Worker; the [security blueprint][security-blueprint] walks through both.

### Locked-down managed site

A hosted or managed site usually has fixed hosts, a controlled network and a change process, so the properties above do not apply.
Pin keys in every case: `kernelKey` on the Gateway, `discovery.workerKeys` on Kernel, and `allowedKeys` on every Worker. Where Kernel
and its Workers share a host, pick local or single-process discovery and run no topic at all. Where they span hosts, the topic is
still how Kernel finds Workers, and the pinned `discovery.workerKeys` list is what admits them. Neither choice removes the DHT: the
transport still starts a HyperDHT node and needs outbound UDP to its bootstrap nodes. A site that blocks that traffic runs the
[local and air-gapped profile][private-dht], with a private bootstrap every component joins. What the DHT costs a managed site is
[measured against a known-endpoint RPC][transport-comparison] for setup, failures, latency, and diagnosability.

## Where `worker.js` fits

The microservices shape is built on [`backend/core/mdk/worker.js`][worker-entry], a shared process entry compatible with pm2,
another supervisor, or a direct `node worker.js`. It is driven by [environment variables][env-service] rather than CLI flags. It
resolves a Worker by package name from where `@tetherto/mdk-core` is installed; `MDK_REPO_ROOT` names where it writes config, not
where the Worker comes from.

Its Workers join the DHT topic, so the Kernel must list their RPC keys in `discovery.workerKeys`; topic admission is closed by
default. One [`worker.js`][worker-entry] runs per service, and the supervisor (for example pm2) owns its lifecycle and resource
limits. The [standalone `worker.js` install pattern][install-pattern] defines the per-Worker mechanics.

A host script for the single-process or local shape calls the programmatic APIs directly: `getKernel()` and `startGateway()` from
[`@tetherto/mdk-core`][mdk-readme], and it constructs [`WorkerRuntimeV2`][worker-runtime-v2] on each Worker package directory, as [`mdk run`][cli-run] does. Local
mode passes `discovery: { mode: 'local' }` to `getKernel()` and publishes each Worker's RPC key to the same shared directory with
`publishWorkerKey()` from `@tetherto/mdk-core/lib/local-discovery`. The [local Worker discovery][worker-discovery-local] section
covers how both sides resolve that directory and how Kernel picks up keys as they appear.

## Relationship to scaling

Topology is orthogonal to scale. [Logical scaling][scaling] is about *how many* Workers and Kernels you run (parallel Workers,
per-site Kernels, multi-site oversight); topology is about *how those processes are packaged* on a given host. You choose both: a
production site typically runs multiple processes and multiple parallel Workers per Kernel.

## Next steps

- Run [same-machine services with shared-directory discovery][worker-discovery-local]
- Run [a multi-Worker site as supervised services, from one machine up to a cross-host deployment][multi-how-to]
- Register [one miner before packaging a whole site][miner-how-to]
- Keep a stack off the public HyperDHT with [private bootstrap nodes][private-dht]
- Weigh [HRPC over HyperDHT against a known-endpoint RPC][transport-comparison] for a managed site

## Links

[architecture]: architecture.md
<!-- docs@tether.io: architecture → concepts/architecture -->

[worker-communication]: architecture.md#how-kernel-communicates-with-a-worker
<!-- docs@tether.io: worker-communication → concepts/architecture#how-kernel-communicates-with-a-worker -->

[gateway-kernel-connection]: ../../backend/core/gateway/README.md#kernel-connection
<!-- docs@tether.io: gateway-kernel-connection → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md#kernel-connection -->

[scaling]: scalability.md
<!-- docs@tether.io: scaling → concepts/scalability -->

[worker-entry]: ../../backend/core/mdk/worker.js
<!-- docs@tether.io: worker-entry → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/worker.js -->

[mdk-readme]: ../../backend/core/mdk/README.md
<!-- docs@tether.io: mdk-readme → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/README.md -->

[install-pattern]: ../../backend/workers/docs/install-pattern.md#standalone-via-workerjs
<!-- docs@tether.io: install-pattern → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/install-pattern.md#standalone-via-workerjs -->

[multi-how-to]: ../guides/deployment/run-all-workers-site.md
<!-- docs@tether.io: multi-how-to → guides/deployment/run-all-workers-site -->

[pm2-services-kernel]: ../../examples/pm2-services/kernel.js
<!-- docs@tether.io: pm2-services-kernel → https://github.com/tetherto/mdk/blob/v1.0.0/examples/pm2-services/kernel.js -->

[private-dht]: ../guides/deployment/private-dht.md
<!-- docs@tether.io: private-dht → guides/deployment/private-dht -->

[miner-how-to]: ../guides/miners/index.md
<!-- docs@tether.io: miner-how-to → guides/miners -->

[worker-discovery-local]: ../../backend/workers/docs/architecture.md#local-mode
<!-- docs@tether.io: worker-discovery-local → https://github.com/tetherto/mdk/blob/v1.0.0/backend/workers/docs/architecture.md#local-mode -->

[glossary]: ../reference/glossary.md
<!-- docs@tether.io: glossary → reference/glossary -->

[hrpc-glossary]: ../reference/glossary.md#hyperswarm-rpc
<!-- docs@tether.io: hrpc-glossary → reference/glossary#hyperswarm-rpc -->

[network-checks]: ../guides/miners/troubleshooting.md#network-checks
<!-- docs@tether.io: network-checks → guides/miners/troubleshooting#network-checks -->

[security-blueprint]: ../guides/security/index.md
<!-- docs@tether.io: security-blueprint → guides/security -->

[transport-comparison]: transport-comparison.md
<!-- docs@tether.io: transport-comparison → concepts/transport-comparison -->

[env-service]: ../reference/setup/environment.md#service-processes
<!-- docs@tether.io: env-service → reference/setup/environment#service-processes -->

[worker-runtime-v2]: ../../backend/core/mdk-worker/README.md
<!-- docs@tether.io: worker-runtime-v2 → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md -->

[cli-run]: ../reference/command-line/cli.md#mdk-run-target-name
<!-- docs@tether.io: cli-run → reference/command-line/cli#mdk-run-target-name -->
