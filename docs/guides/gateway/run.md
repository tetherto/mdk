---
title: Run the Gateway
description: Start the MDK Gateway programmatically, as a standalone process, or connected to a remote Kernel over HRPC
docs@tether_slug: guides/gateway/run
lastReviewedAt: "0.15.0"
---

## TL;DR

> Run the snippets from your own Node.js project, with `@tetherto/mdk-core` installed. Runtime: a host script. The Kernel key
> is written to `~/.mdk/.kernel-key`.

- `startGateway({ kernel })` in the Kernel's own process is the standard path
- A Gateway in another process, on the same host or not, signs in with a `gatewayCredential` for a service account that may
  read the policy. Without it, the Gateway serves no `/auth/*` routes, and one that mounts apps refuses to start with
  `ERR_GATEWAY_AUTH_REQUIRED`.
- On one host, that Gateway finds the Kernel through `~/.mdk/.kernel-key`, and a Kernel with its own `keyFile` needs that
  `keyFile` or `kernelKey` passed. Across hosts, it needs `kernelKey` and its DHT key on Kernel's allowlist.
- The standalone process in `backend/core/gateway` is for contributors: it serves no Kernel, apps, or sign-in

## Overview

This guide covers three ways to run the Gateway: programmatically via `startGateway()` (the standard production path), connected to
a remote Kernel over HRPC (cross-host deployments), and as a standalone process from the source tree (for contributors).

> [!NOTE]
> If Gateway, Kernel, or app are unfamiliar, read [terminology][terminology] first. For a deeper explanation of what the Gateway
> owns and how it connects to Kernel, read the [Gateway concept page][gateway-concept].

## Prerequisites

- [Node.js][node] [>=24][node-version]
- npm 11 [(< 12)][npm-version]
- Programmatic and cross-host paths: a Node.js project with [`@tetherto/mdk-core`][packages-core] installed
  (`npm install @tetherto/mdk-core`, plus `@tetherto/mdk-identity` for the cross-host path). Save each snippet as a file, for
  example `gateway.js`, and run it with `node gateway.js`.
- Cross-host path: a second host for Kernel, reachable from the Gateway host
- Standalone path: a clone of the repository with [the development environment set up][contributor-setup], with commands
  run from the repository root
- [Outbound UDP to the HyperDHT bootstrap nodes][network-requirements]

<Steps>

<Step>

### Programmatic path

Most teams embed `startGateway()` in their own Node.js application rather than running the Gateway as a separate process.
This is the standard production path.

```js
'use strict'

const { getKernel, startGateway } = require('@tetherto/mdk-core')

const main = async () => {
  const kernel = await getKernel({ handleSignals: true }) // Ctrl+C runs the Kernel's cleanups before exit
  await startGateway({ kernel, port: 3000 })
  // HTTP server is up at http://localhost:3000
}

main().catch((err) => { console.error(err); process.exit(1) })
```

> [!WARNING]
> A Gateway started with a Kernel (as above) or with a Gateway credential checks a bearer access token and a `spec.rbac` rule on
> every app route before the request reaches the app, so [write the policy][security-policy] before you expose the port. A Kernel
> from `getKernel()` starts with no policy and no users, so it denies everything until you [pass it `rbac` and create a user from
> code][apps-from-code]. A manifest's `auth` and `permissions` fields change nothing: [every route is authorized this
> way][app-auth], and the Gateway logs a warning at boot for each route that sets `permissions`. A custom `authVerifier` function
> is for a Gateway started with no authority at all; it is not how you add authentication to this path. Only `localhost`,
> `127.0.0.1`, and `[::1]` on the bound port pass the Host check by default, so list the names your clients use in `allowedHosts`
> when you bind to a LAN address. The check stops DNS rebinding in a browser; it is not a network boundary, and [the access token,
> the policy, and a firewall keep the network out][security-host-check].

The full configuration reference, including all `startGateway()` options, is in the [Gateway API reference][gateway-readme].

</Step>

<Step>

### Cross-host path (HRPC)

Use this path when Kernel runs on a separate host. Pass the Kernel HRPC listener public key to `startGateway()` instead of a Kernel instance.
(On a single host, neither is needed: `startGateway()` reads the key from the well-known key file that `getKernel()`
publishes, following the [key resolution order][gateway-kernel-connection]. It still needs the service account below.)

A Gateway in another process checks callers against `spec.rbac` as [its own service account][gateway-security-model], which reads the policy
(`policy: read`). Without that account, a Gateway that mounts apps refuses to start with `ERR_GATEWAY_AUTH_REQUIRED`.

#### 2.1 Create the Gateway's service account

On the Gateway host, create a keypair for the account. The private key stays on this host:

```js
'use strict'

const fs = require('fs')
const { generateCredential } = require('@tetherto/mdk-identity')

const { publicKey, privateKeyPem } = generateCredential()
fs.writeFileSync('gateway-account.pem', privateKeyPem, { mode: 0o600, flag: 'wx' })
console.log('Gateway account public key:', publicKey)
```

Share the public key with the Kernel host. The `wx` flag refuses to overwrite an existing `gateway-account.pem`
(`EEXIST`): a new key would no longer match the one Kernel has registered, so reuse the file you have. To print its public key
again, pass the file's contents to `publicKeyOfPrivate()` from `@tetherto/mdk-identity`.

#### 2.2 Register the account and obtain the Kernel listener key

On the host running Kernel, start Kernel with the account and a policy that lets it read the policy, then print Kernel's
public key:

```js
'use strict'

const { getKernel } = require('@tetherto/mdk-core')

const main = async () => {
  const kernel = await getKernel({
    handleSignals: true, // Ctrl+C runs the Kernel's cleanups before exit
    rbac: {
      enforcement: 'deny',
      roles: [{ name: 'gateway', rules: [{ resources: ['policy'], verbs: ['read'] }] }],
      bindings: [{ role: 'gateway', subjects: [{ kind: 'ServiceAccount', name: 'mdk-gateway' }] }]
    },
    serviceAccounts: [{ name: 'mdk-gateway', publicKey: '<gateway-account-public-key>' }],
    hrpc: { allowlist: [] } // first run; after 2.3: ['<gateway-dht-pubkey-hex>']
  })
  console.log('Kernel listener key:', kernel.getPublicKey().toString('hex'))
}

main().catch((err) => { console.error(err); process.exit(1) })
```

`rbac` is the whole policy Kernel boots with, and `serviceAccounts` the whole set of accounts: Kernel removes every account
not listed, app accounts included. Add the `gateway` role, its binding, and the `mdk-gateway` account to your own policy and
accounts rather than replacing them. `mdk run` uses the same role and account names. Share the listener key with the Gateway host.

The allowlist stays empty on the first run because the key it needs, the Gateway's DHT key, exists only once the Gateway has
started. That key is different from the account key in 2.1: the account key signs the Gateway in to `spec.rbac`, and the DHT
key lets it connect at all. Kernel's allowlist is fail-closed, so until it holds this key, sign-in through the Gateway fails
with `503 ERR_MDK_CLIENT_UNAVAILABLE`. Run 2.3, copy the key from the Gateway host's `~/.mdk/.trusted-keys/gateway.pub` (it
stays the same across restarts) into `allowlist` here, and restart Kernel. Kernel's listener key stays the same, so the
Gateway reconnects without a restart, within a few seconds.

#### 2.3 Start the Gateway with `kernelKey` and `gatewayCredential`

Run this from the directory that holds `gateway-account.pem` from 2.1:

```js
'use strict'

const fs = require('fs')
const { startGateway } = require('@tetherto/mdk-core')

const main = async () => {
  await startGateway({
    kernelKey: '<kernel-listener-pubkey-hex>',
    gatewayCredential: { name: 'mdk-gateway', privateKey: fs.readFileSync('gateway-account.pem', 'utf8') },
    port: 3000,
    handleSignals: true // Ctrl+C closes the Gateway before exit
  })
}

main().catch((err) => { console.error(err); process.exit(1) })
```

The Gateway serves `/auth/login`, `/auth/token` (service-account sign-in), `/auth/refresh`, `/auth/logout`, and `/auth/me`,
and checks every app route against `spec.rbac`.

> [!NOTE]
> Kernel's allowlist, [`getKernel({ hrpc: { allowlist } })`][getkernel-options], is fail-closed: empty admits nobody.
> `startGateway({ kernel })` admits the Gateway's key on an in-process Kernel, and a same-machine Kernel admits it from the
> shared trusted-keys dir, so neither needs the allowlist entry in 2.2. The [Gateway's key options][mdk-readme] set where it publishes that key.

</Step>

<Step>

### Standalone path

To run the Gateway directly from the source tree without embedding it:

```bash
cd backend/core/gateway
./setup-config.sh
npm run dev
```

`setup-config.sh` copies the example configs into place and leaves an existing config alone; [`-f` overwrites it][gateway-config]
with the current example. A run writes `status/`, `store/`, and
`config/facs/logging.config.json` into `backend/core/gateway`, all gitignored.

The standalone Gateway has no Kernel connection, no `/auth/*` routes, and no apps: it answers the Host check and returns
`404` for every route. It is for working on the Gateway's HTTP layer; the other paths give a Gateway that serves apps.

For production mode:

```bash
npm start
```

> [!NOTE]
> The standalone path is intended for contributors working on the Gateway itself. For application development, embed `startGateway()`
> in your own project rather than running it standalone.

</Step>

</Steps>

## Next steps

- [Add routes with the plugin system][app-authoring]
- [Review all configuration options][gateway-readme]
- Understand the [extension model, auth design, and Kernel connection][gateway-concept]
- Choose a [deployment shape][deployment-topologies]

## Links

[npm-version]: ../../reference/setup/environment.md#why-npm-stays-below-12
<!-- docs@tether.io: npm-version → reference/setup/environment -->

[terminology]: ../../reference/glossary.md
<!-- docs@tether.io: terminology → reference/glossary -->

[gateway-concept]: ../../../backend/core/gateway/README.md
<!-- docs@tether.io: gateway-concept → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/gateway/README.md -->

[gateway-readme]: ../../../backend/core/gateway/README.md
<!-- docs@tether.io: gateway-readme → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/gateway/README.md -->

[gateway-kernel-connection]: ../../../backend/core/gateway/README.md#kernel-connection
<!-- docs@tether.io: gateway-kernel-connection → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/gateway/README.md#kernel-connection -->

[gateway-security-model]: ../../../backend/core/gateway/README.md#security-model
<!-- docs@tether.io: gateway-security-model → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/gateway/README.md#security-model -->

[app-authoring]: apps.md
<!-- docs@tether.io: app-authoring → guides/gateway/apps -->


[app-auth]: apps.md#auth-and-permissions
<!-- docs@tether.io: app-auth → guides/gateway/apps#auth-and-permissions -->

[security-policy]: ../security/index.md#step-4-write-the-policy-and-put-identity-in-the-gateway
<!-- docs@tether.io: security-policy → guides/security#step-4-write-the-policy-and-put-identity-in-the-gateway -->

[security-host-check]: ../security/index.md#step-4-write-the-policy-and-put-identity-in-the-gateway
<!-- docs@tether.io: security-host-check → guides/security#step-4-write-the-policy-and-put-identity-in-the-gateway -->

[deployment-topologies]: ../../concepts/deployment-topologies.md
<!-- docs@tether.io: deployment-topologies → https://github.com/tetherto/mdk/blob/v0.15.0/docs/concepts/deployment-topologies.md -->

[mdk-readme]: ../../../backend/core/mdk/README.md#startgatewayopts--promisewrkserverhttp
<!-- docs@tether.io: mdk-readme → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/mdk/README.md#startgatewayopts--promisewrkserverhttp -->

[apps-from-code]: apps.md#start-apps-from-code
<!-- docs@tether.io: apps-from-code → guides/gateway/apps#start-apps-from-code -->

[network-requirements]: ../../reference/setup/environment.md#requirements
<!-- docs@tether.io: network-requirements → reference/setup/environment#requirements -->

[packages-core]: ../../reference/setup/packages.md#core
<!-- docs@tether.io: packages-core → reference/setup/packages#core -->

[contributor-setup]: ../../../CONTRIBUTING.md#development-environment-setup
<!-- docs@tether.io: contributor-setup → https://github.com/tetherto/mdk/blob/v0.15.0/CONTRIBUTING.md#development-environment-setup -->

[gateway-config]: ../../../backend/core/gateway/README.md#configuration
<!-- docs@tether.io: gateway-config → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/gateway/README.md#configuration -->

[getkernel-options]: ../../../backend/core/mdk/README.md#getkernelopts--promisekernelmanager
<!-- docs@tether.io: getkernel-options → https://github.com/tetherto/mdk/blob/v0.15.0/backend/core/mdk/README.md#getkernelopts--promisekernelmanager -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->
