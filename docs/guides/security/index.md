---
title: Site security blueprint
description: Steps, options, and suggestions for securing an enterprise MDK site assembled from UI, Gateway, Kernel, and Workers
docs@tether_slug: guides/security
---

> [!WARNING]
> MDK enforces user identity and an access policy at every entry point, and it fails closed: a stack whose `spec.rbac` binds nobody
> refuses every call. That policy, TLS, network isolation and secrets are still part of the site you build. Treat
> the [MVP site example][mvp-site-example], MDK's example mining site in `examples/mvp-site`, and per-family snippets as boot demos, not a production template.

## Overview

Walk the steps to understand how to secure an enterprise site you assemble from MDK: UI, Gateway, Kernel, and Workers on separate hosts or
containers. MDK leaves these controls to you on purpose. The SDK coordinates devices; your site owns who may talk to it.

Every caller signs in to the Kernel's [token issuer][identity] and gets a short-lived access token. One policy, `spec.rbac` in
`mdk.yaml`, decides what that identity may do, and the Gateway (users), the MCP server (AI agents) and the Kernel (apps and every
other caller) evaluate it with the same [RBAC library][rbac]. Your site owns the policy's content and the network it runs on.

This page presents what to do, the options MDK gives you, and a suggested default. It covers:

- [Network layout](#step-1-choose-a-network-layout)
- [Kernel admission](#step-2-admit-the-gateway-to-kernel)
- [Worker access](#step-3-isolate-workers-and-devices)
- [Policy and Gateway identity](#step-4-write-the-policy-and-put-identity-in-the-gateway)
- [Write authorization](#step-5-authorize-writes)
- [UI sessions](#step-6-wire-the-ui-session)
- [MCP and agents](#step-7-optional-mcp-and-the-operator-agent)
- [Secrets and operations](#step-8-handle-secrets-stores-and-day-two-operations)

> [!TIP]
> The companion pages, [security boundaries][security-boundaries] (what each layer trusts) and the [control plane][control-plane]
> (how a request travels) cover related concepts.

## What MDK enforces and what you own

Build around these. They are the behavior of the `1.x` line.

| Layer   | What MDK does                                                                          | What you own       |
| ------- | -------------------------------------------------------------------------------------- | ------------------ |
| Policy  | `spec.rbac` in `mdk.yaml` is the only place policy is written. Default deny, no superadmin (`admin` is an ordinary role holding wildcards), an invalid policy refused at load | The roles and bindings, reviewed like code |
| UI      | `passwordAuth()` signs in through the Gateway, keeps the access token in memory (never in `localStorage`) and the refresh token in an `HttpOnly` cookie | HTTPS, a real `apiBaseUrl`, calling `restore()` before the first render, hiding write controls the user cannot use |
| Gateway | Serves `/auth/*` from the Kernel's token issuer. Checks a bearer token and a `spec.rbac` rule on every app route; no route is open. Host allowlist (loopback), rate limit, Helmet headers, body limit on by default. The Host allowlist blocks DNS rebinding in browsers; it is not a network boundary. The Gateway's own HRPC listener (`r0`) admits no peers by default | TLS in front, `allowedHosts`, `trustProxy` set to the address of a proxy you control, a firewall on the bound port, keeping `r0.allow` empty |
| App runtime | Runs one app's controllers in its own process and admits only the Gateway's and MCP server's keys. Calls Kernel as service account `app:<name>`, holding only the grant its `mdk-app.yaml` `permissions` requested, and acting for the signed-in user through `req.mdk` so Kernel checks the user too | Reviewing an app's code and requested grant before installing it, narrowing the grant |
| Kernel  | Admits a key to connect (allowlist or trusted-keys dir), which grants nothing. Checks the access token on every request but sign-in against `spec.rbac`, per action and per device. Records every `command.request` attempt | Admitting the right keys, the policy, guarding the Kernel store |
| Workers | Noise transport and key-addressed HRPC. Admit only the Kernel's client key, so every device call passes the Kernel's checks and write-command log | Network isolation, device secrets, payload checks |
| MCP / agent | `POST /mcp` on `127.0.0.1`. Each agent signs in as its own service account and lists only the tools its rules allow | Agent accounts and their bindings, human approval for writes |
| Devices / pools | Vendor protocol APIs and authentication. The [Bitdeer Worker][run-bitdeer] is the reverse: it runs an MQTT broker that containers publish into, on all interfaces and accepting anonymous clients unless you set `mqttCredentials` | Device-network isolation, `mqttCredentials`, `mqttHost` and `mqttTls` on every Bitdeer Worker |

Consumers enter through the Gateway; AI agents enter through the standalone MCP server. The browser never holds a Kernel key. Direct Kernel or Worker
reachability is a backend-network concern, not a product feature.

## Blueprint

<Steps>

<Step>

### Step 1: Choose a network layout

Pick a [deployment topology][deployment-topologies] before you write policy. Isolation is the first control; identity and policy sit on top of it.

#### Options

| Option                 | When to pick it                        | Trade-off                                                |
| ---------------------- | -------------------------------------- | -------------------------------------------------------- |
| Single process         | Local demos, tests, smallest footprint | One heap. A compromise of the process is the whole site. |
| Local (one OS process per service, shared directory) | One machine, production-like restarts, or a step toward microservices | Stronger isolation than a single heap. Kernel and Workers still share the host, and the trusted-keys dir is the admission boundary. No discovery topic, but HRPC between the processes still runs over HyperDHT, on the public bootstrap nodes unless you set up a [private DHT][private-dht]. |
| Microservices over DHT | Enterprise sites: separate hosts or containers, resource limits per service, Workers away from Kernel | Peers that know the discovery topic can find Kernel and Workers. Key distribution and a Kernel allowlist are mandatory. |

Suggested default: [microservices][deployment-topologies] (one process or container per service, discovery over DHT), with three
networks you define:

- Operator: UI origin and Gateway HTTP, behind TLS and a reverse proxy you control
- Backend: Kernel, app runtimes, MCP server, and Workers, no inbound path from browsers or agents
- Devices: miner, container, meter, and pool APIs, reachable only from the Workers that own them

Pass the Kernel public key to a remote Gateway as `kernelKey`. Treat the DHT discovery topic as deployment configuration, not a
credential: generate a site-specific topic, distribute it out of band, and do not reuse example or well-known values. Pair this
shape with a [Kernel allowlist](#step-2-admit-the-gateway-to-kernel) that names every caller key.

Do not pass [`@tetherto/mdk-client`][mdk-client] or Kernel keys into the browser. HTTP to the
Gateway is the only operator path.

</Step>

<Step>

### Step 2: Admit the Gateway to Kernel

[Admission][kernel-admission] decides which keys may connect to Kernel. It admits nobody by default and grants nothing: what an
admitted caller may do comes from its access token and `spec.rbac`.

#### Options

| Option          | When to pick it        | Trade-off                                                                                        |
| --------------- | ---------------------- | ------------------------------------------------------------------------------------------------ |
| In process (`startGateway({ kernel })`) | Single process, or `mdk run` | The Gateway key is admitted for you. Nothing to distribute |
| [Trusted-keys dir][trust-and-admission] | Separate processes on one machine | The Kernel admits every `<name>.pub` in the dir. Anyone who can write the dir is admitted, so keep it `0700` and owned by the service user |
| Allowlist each key (`hrpc.allowlist`, `kernel.allowKey()`) | Every multi-host site | You distribute the Gateway, MCP server and app runtime keys yourself, and update the list when a key rotates |

Suggested default across hosts: one persistent key per caller, each hex public key on the Kernel's allowlist:

```js
const kernel = await getKernel({
  hrpc: { allowlist: ['<gateway-key-hex>', '<mcp-key-hex>', '<app-runtime-key-hex>'] }
})
```

A [standalone allowlist example][auth-allowlist-example] runs a Kernel and a Gateway with this allowlist, then calls the Kernel as
the Gateway and as an unlisted key to show which one gets in.

[Trust and admission][trust-and-admission] lists each caller's key and where to read it. Every caller's key is persisted in its
store, so treat each store with the same care as a TLS key: a copy of it presents that caller's transport identity.

Admission alone gets a caller nowhere. A Gateway or MCP server in its own process also signs in as its service account
(`mdk-gateway`, `mdk-mcp`) to read the policy it enforces, which needs `policy: read`; `mdk rbac init` binds both to a `gateway`
role holding exactly that. Each app runtime signs in as `app:<name>`. A service account's token is bound to the transport key that
signed in, so a copied token is refused from any other key.

Kernel [admits Workers from the DHT topic][kernel-worker] the same way, by `discovery.workerKeys`. Leave
`discovery.allowAnyWorker` off outside throwaway experiments: with it, any peer that knows the topic can register as a Worker and
receive the commands, including credentials, for its device family.

On separate hosts, pass Kernel's public key to the Gateway as `kernelKey`. Do not rely on the well-known key file
(`~/.mdk/.kernel-key`) across machines. Where that file still exists on the Kernel host, it holds the public key, written
world-readable (`0644`) inside a directory you own; it is not deleted on shutdown. Do not expose Kernel's HRPC listener off the backend network.

</Step>

<Step>

### Step 3: Isolate Workers and devices

[`WorkerRuntime`][worker-runtime] answers only the keys in its `allowedKeys`. Give each Worker the
[Kernel's client key][trust-and-admission] (`kernel.getClientPublicKey()`, not its listener key) as its only entry, and leave out the
Gateway's key; `mdk run` and the `@tetherto/mdk-core` helpers do this for you. Every device call then goes through Kernel, where
`spec.rbac` and the write-command log apply. The device network is still yours to isolate: a Worker's key protects the Worker, not
the miner behind it.
[Security boundaries][security-boundaries] give the trust-boundary rationale behind the controls below.

#### Options

| Option                                               | When to pick it | Trade-off                                                                   |
| ---------------------------------------------------- | --------------- | --------------------------------------------------------------------------- |
| Workers only on the backend network, `allowedKeys` holding the Kernel client key | Every site | Operational discipline: no Worker port or DHT topic on the operator network |
| One Worker process per trust zone | Different device families or vendors must not share credentials | More processes to supervise                    |
| Device APIs on a third network (CGMiner `4028`, miner HTTP, container APIs) | Real hardware | Required when the vendor protocol has weak or no auth ([Avalon][run-avalon] / CGMiner have none; [Antminer][run-antminer] uses digest auth; [Whatsminer][run-whatsminer] uses a device password) |
| `allowAll` on `WorkerRuntime` (`MDK_WORKER_ALLOW_ALL=1`) | Throwaway local experiments only | Any peer that learns the Worker key reaches devices with no policy check and no log entry. `mdk run` never sets it |

Suggested default: persist each Worker's `storeDir` so its key is stable, treat that key as a machine identity, and register the Worker
with Kernel only after the device network is isolated. On DHT, keep the discovery topic off the operator network and out of git.
Worker public keys are not secret: Kernel returns a Worker's key to any caller whose rules grant `workers: read` on it, so each
Worker's `allowedKeys` holding only the Kernel client key is what keeps other callers out. Keeping Worker keys out of git is still
worth doing as defense in depth: a known key names a target, and under an `allowAll` misconfiguration it is all a peer needs to
reach devices. Inject device passwords and pool API keys from a secret manager or protected environment. Never put secrets in
`mdk.yaml`, `mdk-contract.json`, git, or a committed seed file: `mdk.yaml` takes a [`${VAR}` placeholder][env-vars] instead.

Validate command payloads again in the handler (types, ranges, allowed targets). Kernel checks the command name and params against
the contract; it does not know your hardware's unsafe parameter combinations. Redact credentials and vendor responses in handler errors
and logs. For CGMiner-style devices, network isolation is the control: changing the Worker `password` field does not add a wire
handshake the protocol lacks.

</Step>

<Step>

### Step 4: Write the policy and put identity in the Gateway

`spec.rbac` in `mdk.yaml` is the only place policy is written. The Kernel applies it at every start and on `mdk rbac apply`; a
policy that fails validation is refused and the one in force stays. A rule names resources, verbs and, optionally, `resourceNames`;
a binding ties a role to `User`, `Group` or `ServiceAccount` subjects. The [RBAC vocabulary][rbac-vocabulary] lists every resource,
including `devices` (named `family/brand/worker/device`), `actions`, `commands`, `policy`, `identities` and app routes
(`<app>/<path>` with `get`, `list`, `create`, `update`, `delete`).

A package never decides who may call it. An app only requests its own Kernel access in `mdk-app.yaml` (`permissions`, required);
`mdk add app`, `mdk create app`, `mdk onboard` and `mdk rbac init` write that request as role `app-<name>` bound to service account
`app:<name>`, and the role is yours to narrow from then on. `mdk validate app <name>` fails when the grant is missing, differs from
the request, or binds nobody. Who may call the app's routes is set by your own roles.

The Gateway is the user identity seam. It serves the [sign-in routes under `/auth`][gateway-http-api] from the Kernel's token
issuer. A client that keeps no cookies, such as a script, sends
`"refreshIn": "body"` at login and gets its refresh token in the body instead; the [Gateway HTTP API
reference][gateway-http-api] covers it. `mdk login` signs in to the Kernel directly, not through `/auth`.

On every app route it checks a bearer access token and a `spec.rbac` rule for the route's resource and verb
(`401 ERR_AUTH_UNAUTHORIZED`, `403 ERR_AUTH_FORBIDDEN`) before body validation, the cache, or the app. The Gateway reference lists
[every error an app route can answer][app-route-errors], in the order the checks run. A route that declares
`resourceName` (from a param, query or body field) is checked for that instance. The app receives the verified identity,
`{ kind, sub, email?, groups? }`, as `req._info`, never the token. The [Gateway apps guide][app-auth] covers the route fields.

#### Options

| Option                                  | When to pick it | Trade-off                             |
| --------------------------------------- | --------------- | ------------------------------------- |
| [`mdk rbac init`][cli-access-policy] | Every stack, and after `mdk add app` | Binds `mdk-cli` to `admin`, `mdk-gateway` and `mdk-mcp` to `gateway` (`policy: read`), and writes each app's grant. A role you edited is left alone |
| [`mdk user add <name> --admin`][first-operator] | The first operator | Writes the `admin` role if missing and binds the user. Keep the number of admins small; `admin` holds every wildcard |
| Narrow roles bound to `Group` subjects (`mdk user add --group`) | Teams with different duties (read-only staff, one rack's technicians) | More roles to review. `resourceNames` such as `rack-3-*` keep a technician to one rack |
| A custom `authVerifier` with no authority | A Gateway started with neither a Kernel nor a credential | Not checked against `spec.rbac`, and refused in `mdk.yaml` (`spec.gateway.config.authVerifier`). Outside the supported path once a stack has a policy |

> [!CAUTION]
> `resourceNames` bounds which devices an identity may address, not whose data it may see. A `stat-*` aggregate log is
> shared: a read is authorized against the device it is addressed to and returns the stored series without narrowing it
> to that device, so an identity scoped to one device can read a total that other devices contributed to. A tag the
> addressed device does not carry is still refused (`ERR_LOG_TAG_FORBIDDEN`), and the other devices stay unaddressable.
> Every other store query addressed to a device (`list`, `logs_multi`, `historical_logs`, `stats`, `thing_config`)
> answers for that device only; `count`, `config`, `settings` and `ext_data` are Worker-level facts. A Worker-scoped
> read (`pullWorkerQuery`) is checked against every device of the Worker. The contract per query type is listed in the
> [apps guide][apps-read-contract]. Where tenants must not
> see each other's figures, separate them by Worker so they share no aggregate, rather than by `resourceNames` alone.

Suggested default: run `mdk rbac init` before the first `mdk run` (a `spec.rbac` that binds no user and no group, and whose
bound subjects include nobody who may write the policy, makes `mdk run` refuse to boot the Kernel, which could not be handed a
policy afterwards), [create the first operator][first-operator] with `mdk user add <name> --admin`, then give
everyone else a narrow role bound by group. `mdk user add` needs a running Kernel, so the order is `mdk rbac init`, then
`mdk run` (or `mdk run kernel`), then `mdk user add`. Read the effective policy with `mdk rbac show` after every change,
and keep `mdk.yaml` in review like code.
Single sign-on federation is not built in: users and passwords live in the Kernel's identity store.

```yaml
spec:
  rbac:
    enforcement: deny
    roles:
      - name: viewer
        rules:
          - resources: ["*"]
            verbs: [get, list]
          # `*` with Gateway verbs covers app routes only: a Kernel resource whose
          # verbs collide with them (workers: list, delete) must be named
          - resources: [workers]
            verbs: [list]
      - name: rack3-tech
        rules:
          - resources: [ops-center/miners/command]
            verbs: [create]
            resourceNames: ["rack-3-*"]
    bindings:
      - role: viewer
        subjects: [{ kind: Group, name: ops-team }]
      - role: rack3-tech
        subjects: [{ kind: User, name: tech@example.com }]
```

> [!NOTE]
> The Gateway sanitizes error bodies: only `ERR_*` codes and Fastify's own 4xx errors reach the client verbatim; the
> [Gateway security model][gateway-security] details the shape and what gets logged instead.

Also, on the Gateway:

- Terminate TLS in front of it: over plain HTTP on a network the browser keeps no refresh cookie, so every reload signs the user
  out ([the cookie rule][gateway-security])
- Set `trustProxy` only behind a TLS proxy you control, to that proxy's address or subnet: it makes the Gateway see `https`. Not
  `true`: it trusts every `X-Forwarded-For` entry, so a client sets its own IP and escapes the rate limit. A hop count is refused,
  since it trusts no proxy
- List the names clients use in `allowedHosts`; only loopback on the bound port passes the Host check by default. The check stops
  a DNS-rebinding page in a browser from reading the Gateway; it does not keep the network out, because any client can send
  `Host: localhost`. What keeps the network out is the token and `spec.rbac` check, and a firewall on the bound port
- Tune [`rateLimit`][gateway-config], for writes too. It is counted before the auth check, so failed sign-ins and failed bearer tokens are throttled too.
- Keep [`authRateLimit`][gateway-config] low: it caps failed sign-ins on `POST /auth/login` per client address and username and on `POST /auth/token` per address and service account, `10` a minute by default, with `maxPerAddress` (`100` requests by default) across all names from one address and, on `/auth/login`, `maxPerAccount` (`50` failures by default) across all addresses for one username, apart from `rateLimit`, so a client cannot spend the global budget guessing passwords, and one client's failed attempts do not lock others out of their own accounts. Behind a reverse proxy, set `trustProxy`: otherwise every client shares the proxy's address and its `maxPerAddress` budget, and the Gateway warns at boot.
- Ship the Gateway's `authz` decision lines (subject, route, resource, verb, decision, policy version) to your log store

</Step>

<Step>

### Step 5: Authorize writes

Kernel checks every write against `spec.rbac`, whichever path it takes. A `command.request` needs `devices: write` on its target
device, and a command scoped to a worker or rack needs it on every device that worker owns. Every attempt, refused ones included, is
recorded in the [write-command log][write-command-log] with the caller's subject and the roles `spec.rbac` binds to it; reading it
with `command.log` needs `commands: read`. When an app acts for a signed-in user (`req.mdk`), Kernel verifies the user's own token,
requires both the app's and the user's rules to allow the write, and records the user as the caller via the app. When an app
serves an agent's MCP call, Kernel authorizes the app alone and records the agent's service account as the caller via the app,
with the operator the agent reports approved the call as `approvedBy`.

#### Options

| Option                                | When to pick it | Trade-off                               |
| ------------------------------------- | --------------- | --------------------------------------- |
| Direct command ([`command.request`][kernel-command-dispatcher]) | Low-impact, operator-in-front actions (LED, a single-device reboot) | Fast. One identity's `devices: write` rule is the only gate |
| Approval-gated write ([`action.push`][kernel-action-manager], then votes) | Fleet-changing actions: power mode, pool assignment, container PDU, bulk reboot | Slower. A push needs `actions: write` and `devices: write` on every device it resolves to. A vote is checked against the stored action's target devices with the voter's own `devices: write` rule. The [write-actions guide][write-actions] covers the HTTP side |
| Agent-proposed write with a human approval pause | Operator agent (`approvalTimeoutMs` on [`@tetherto/mdk-app-agent`](https://github.com/tetherto/mdk-app-agent)) | The model cannot execute a write until someone approves |

For a caller with a token, the voter and requester are the operator it acts for (`req.mdk`), else the caller's own identity,
on both push and vote. Naming another voter
without the operator's token needs `actions: delegate`. Prefer `req.mdk`, which needs no `delegate` grant, and grant `delegate`
only to an app whose code you trust to name the right user.

#### Provisioning a device

Registering, updating or forgetting a device is a write action (`registerThing`, `updateThing`, `forgetThings`) pushed
through the Kernel with the target Worker in `params[0].workerId`. It needs `actions: write` to push, and
`devices: write` on every device the push resolves to.

The payload requires `voter` (`ERR_PAYLOAD_VOTER_REQUIRED`), so a push without one is refused before its targets are
resolved. The Kernel evaluates the caller's own identity and rules, never what a payload asserts.

`updateThing` and `forgetThings` name a device the registry already knows, so a `devices: write` rule narrowed with
`resourceNames` matches them normally. `registerThing` does not: the device is not in the registry yet, so it resolves
to no instance name, and a rule scoped to instances never matches a request that names none. Registering needs an
unscoped `devices: write` rule, which grants write access to every device the policy covers. Bind that to a dedicated
provisioning account rather than to an operator role, and keep the scoped rule for everything else.

This is a current limitation, not the final shape. The Kernel knows the target Worker when the push arrives, so a
rule scoped to a Worker (`family/brand/worker`) can follow later; a rule scoped to a device id never can, because the
id does not exist until the Worker has registered the device. `registerThing` is served only by a Worker on the
[Worker Runtime's store services][worker-store-services]; a `WorkerRuntimeV2` device list is fixed when it starts.

A push that resolves and executes means the configuration is persisted. The running Worker does not publish the new
device: it appears after the Worker restarts against the same store.

Suggested default: approval-gated writes for anything that changes hash, power, or network membership, with the people who vote bound
to a role holding `actions: vote` and `devices: write` on the affected devices. Direct commands only where a single operator's
`devices: write` rule is enough. Keep `commands: read` with the people who audit. The [`mdk doctor --security`][cli-security-checks]
`one-vote` check fails a project whose `allowlistActions` lets one vote approve a high command.

</Step>

<Step>

### Step 6: Wire the UI session

[`passwordAuth()`][ui-sessions] from `@tetherto/mdk-ui-foundation` signs a user in through the Gateway's `/auth/login`. The access
token stays in memory, and the refresh token in a cookie page scripts cannot read ([how the Gateway sets it][gateway-http-api]).
"In memory" is literal: with no `store` option the provider keeps the session in a store of its own and writes no token to
`localStorage`, because a token on disk is readable by any injected script and outlives the tab — which would give back exactly
what the `HttpOnly` cookie was chosen to protect. Passing `store: authStore` opts into persistence; prefer `restore()`.
The provider renews the token on a timer and on a `401`, and tabs refresh one at a time under a Web Locks lock. A refresh token
works once, and presenting a used one revokes the whole session, with a short grace for two clients refreshing at once: the
[identity package's session rules][identity-sessions] give the details.

`restore()` presents the refresh cookie on every call and keeps no local record of whether a session exists. It cannot: the
cookie is httpOnly, and a session can begin where the page never sees it — the Gateway's OAuth callback sets the cookie and
redirects back, so the page runs no sign-in at all. A remembered answer goes stale and silently buries that session, which is
why the `mdk:auth:session` flag that development builds before `0.15.0` used for this is gone. The cost is one refresh call,
answered `401`, on a first visit. [When `restore()` asks][ui-sessions] is in the package reference.

#### Options

| Option                                  | When to pick it | Trade-off                             |
| --------------------------------------- | --------------- | ------------------------------------- |
| `passwordAuth({ baseUrl })` | Every dashboard on an MDK stack | Needs TLS on a network, or the browser keeps no refresh cookie. Nothing is persisted, so a reload needs `restore()`. You own the sign-in page |
| `bearerTokenAuth()` | A client that already holds an access token (a script, a kiosk handed a token) | No refresh; the session ends on `401`. Persists the token to `localStorage['mdk:auth']` — it has no cookie to rebuild from — so pass `store: createAuthStore()` where that is not wanted |
| `gatewayRedirectAuth({ oauthBaseUrl })` | **Deprecated — the legacy mining Gateway only** | On an MDK stack use `passwordAuth()` with `restore()`: have your identity app sign the user in to the Gateway and let it set the refresh cookie, instead of redirecting back with `?authToken=`. This provider keeps the token in `localStorage`, signs out locally only, and its `POST /auth/token` refresh is service-account sign-in on an MDK Gateway, which answers `400`. If you do use it, you must echo the `state` nonce back — see below |
| `noAuth()` | Fixture-backed demos | No token. Every app route on a real stack answers `401` |
| Custom `AuthProvider` | A session model the presets do not cover | You implement `getToken`, refresh, and sign-out |

Pass whichever you pick to `<MdkProvider auth={...}>`. With no `auth` prop you get `bearerTokenAuth()`: a token read from the
store, and nothing that adopts a session from the page URL.

#### The OAuth redirect contract

> [!IMPORTANT]
> This section describes the **deprecated** `gatewayRedirectAuth` path, kept for the legacy mining Gateway.
> On an MDK stack, do not hand a token back on the address bar at all. Have your identity app sign the
> user in to the Gateway so it sets the `httpOnly` refresh cookie, then run the session with
> `passwordAuth()` and `await session.restore()`. There is then no token in the URL to bind a nonce to,
> no token in `localStorage`, and `signOut()` ends the session at the issuer.

`gatewayRedirectAuth` completes a sign-in your identity app starts — MDK ships no OAuth implementation. The round trip is bound
to a one-time nonce, and **your identity app has to carry it**:

1. Sign-in leaves the browser at `${oauthBaseUrl}/oauth/google?state=<nonce>`. MDK generates the nonce and keeps it in
   `sessionStorage` under `mdk:auth:oauth-state`, scoped to that tab.
2. Your identity app authenticates the user and redirects back with **both** parameters: `/?authToken=<token>&state=<nonce>`,
   the `state` value unchanged.

   This is more than forwarding a query parameter. The nonce has to survive the detour to the identity provider, and the
   `state` you send *to* that provider is already spoken for — it is your own CSRF defense for the provider leg, and it
   must stay yours. Park MDK's nonce somewhere that outlives the hop (a short-lived cookie on your callback path, or
   packed alongside your own state) and attach it when you finally redirect to the UI. A handler that simply drops
   unrecognized query parameters at the start of the flow — which is the common shape — will not round-trip it.
3. MDK compares the two, spends the nonce, adopts the session, and scrubs both parameters from the address bar.

A token arriving without a matching nonce is refused and a warning is logged. That is what stops **login CSRF**: without the
check, anyone who can get an operator to open `https://your-app/?authToken=<their token>` silently puts that operator inside the
sender's session, where everything they read and every action they take belongs to the attacker.

Start the flow with `<SignInGoogleButton>` or the provider's own `signIn()`. Assigning `window.location.href` yourself skips the
nonce, and the token you come back with will be rejected; if you need a custom trigger, call `beginGatewayRedirect()`.

`gatewayRedirectAuth({ requireState: false })` turns the check off. It exists only to keep an existing deployment working while
its identity app learns to echo `state`, and it restores the vulnerability in full for as long as it is set.

Suggested default for a production dashboard:

- `passwordAuth({ baseUrl: httpsOrigin })` passed to `<MdkProvider>`, with `restore()` before the first render
- HTTPS end to end, a real `apiBaseUrl`, no Vite dev proxy
- One fetch client (the provider's `fetcher`) so pages cannot skip `Authorization`
- Route guards on any view that can mutate the fleet (the shell template uses `<RequireAuth>`)
- Hide write controls the user's roles do not allow. Hiding is not authorization; the Gateway and Kernel still deny
- Static bundle behind the same proxy that terminates TLS. Do not run `vite dev` as the production UI

</Step>

<Step>

### Step 7: (Optional) MCP and the operator agent

MCP is optional. The standalone [`@tetherto/mdk-mcp`][mcp-agents] process binds `127.0.0.1` and answers `POST /mcp`. With an authority
(an in-process Kernel, or `mdk run mcp` signing in as `mdk-mcp`), every request needs an agent's own access token, each agent's
`tools/list` is filtered by its rules, and each call is checked as the Gateway checks the same route. A tool scoped by an instance name
is listed when some instance is allowed and checked per call; a tool with no declared access is not offered. The static
`spec.mcp.token` and `spec.mcp.identity` are refused. A server embedded through `createMcpServer()` with no authority refuses to start without a
`token` when it would serve hand-authored `mcp-plugin.json` tools, write tools, or tools backed by a static `identity`: loopback
does not keep out other accounts on the same host.

#### Options

| Option           | When to pick it             | Trade-off                                         |
| ---------------- | --------------------------- | ------------------------------------------------- |
| No MCP, no agent | Dashboards and scripts only | Smallest surface                                  |
| One service account per agent on loopback | Any agent | `mdk sa add <agent>`, a binding in `spec.rbac`, then `mdk sa token <agent>` (or `ServiceAccountTokenSource`) for its bearer token. The agent reaches apps as itself |
| Operator agent app on the Gateway | In-process chat for people who already signed in | Keep `approvalTimeoutMs` on. Chat sessions bind to the signed-in user's `sub`, so one operator cannot read another's |
| MCP published past localhost | An agent runtime on another host | Put TLS in front and add the name to `allowedHosts`. The token check still applies; the transport is yours |

Suggested default: leave MCP on `127.0.0.1`, give each agent its own service account with a read-only role, and grant write tools only
with `allowWrite` or `allowTools` plus a rule that allows them. Treat the model provider (`qvac` or an OpenAI-compatible URL) as
sensitive infrastructure: prompts can include site topology and, if you are careless, secrets.

</Step>

<Step>

### Step 8: Handle secrets, stores, and day-two operations

#### Options for secrets

| Option               | When to pick it | Trade-off                                                |
| -------------------- | --------------- | -------------------------------------------------------- |
| Secret manager (Vault, cloud SM, Kubernetes secrets) into the host process | Production | Extra moving part. This is the suggested default. |
| Protected environment, or the project's [`.env`][env-file], on a locked-down host | Small single-host sites | Rotation and audit are your scripts |
| Values in git, `mdk.yaml`, `mdk-contract.json`, example `site.deploy.json`, or the UI bundle | Never | Credentials leak with the repo or the browser |

#### Options for process lifecycle

| Option                                    | When to pick it | Trade-off                           |
| ----------------------------------------- | --------------- | ----------------------------------- |
| `SIGINT` / supervisor stop so WAL and cleanup run | Always | A `SIGKILL` can leave `.mdk-data` / `storeDir` unusable. The next boot may look healthy with zero Workers. |
| Health check on the Gateway HTTP port only | Insufficient | The Gateway keeps serving HTTP while the Kernel is unreachable; Kernel-backed calls fail with `ERR_MDK_CLIENT_UNAVAILABLE` until it is back. |

Suggested default:

- Mode `0700` (or equivalent) on the Kernel db directory, `.mdk/`, the trusted-keys dir and Worker `storeDir`, and `0600` on seed,
  key and credential files, the project's `.env` included. The Kernel store holds users, password hashes and the token
  signing key; `.mdk/credentials/` holds every app's and agent's private key. Encrypt at rest if the host requires it
- Back up those directories as operational data, with the same access control as the live files
- When staff leave, `mdk user disable` or `mdk user remove` them: their access tokens stop at the Kernel at once, and their bindings stay
  until you remove them from `spec.rbac`
- Rotate service-account keys with `mdk sa rotate`, and Kernel, Gateway and Worker transport keys when a host is rebuilt, updating the
  allowlist in the same change
- Practice recovery from a wiped data directory before an incident
- Watch Gateway-to-Kernel errors and the Gateway's policy version, not only the HTTP port
- Run [Node.js][node] [>=24][node-version]. Pin lockfiles. Prefer non-root containers with a read-only root filesystem
- Move to the newest release of a supported MAJOR once you have reviewed it: fixes ship there and are not backported to
  older MINOR releases ([Where fixes ship][releases-support]), and an end-of-life MAJOR such as `0.x` gets none. Report product issues through the [security policy][security-policy], not public
  GitHub issues

#### Revoke access on every admitted path

Trusted-directory watchers add keys; deleting a `.pub` file does not revoke an admission in running processes. Use `kernel.revokeKey(key)`
and each affected `runtime.revokeKey(key)`, and remove the publication and startup configuration that would admit it again. Check the
live Kernel and Worker allowlists, not just files on disk, and verify that refused calls fail after revocation and after restart.

</Step>

</Steps>

## Trust boundaries and known limits

These hold by design. Plan the site around them.

| Boundary or limit | What happens | What to do |
| ----------------- | ------------ | ---------- |
| App routes are a confused-deputy boundary | The Gateway checks the user against the route's rule and forwards their token. A controller calling Kernel through `req.mdk` acts for that user: Kernel checks both `app:<name>` and the user. A controller calling through `config.mdkClient` acts as the app alone, and Kernel does not re-check the user | Use `req.mdk` for work done for a request, keep each app's grant narrow (`resourceNames`), and review app controller code like any privileged service |
| Policy at a remote Gateway | A Gateway or MCP server in its own process polls the policy. A failed poll keeps the last good policy, so a Kernel blip does not lock the site, but only for a bounded time, after which it allows nothing until a poll succeeds ([intervals][gateway-security]). Kernel switches at once | Watch for failing polls; run the Gateway in the Kernel's process where an instant switch matters |
| Revoked access tokens at the edge | A change that revokes a subject's tokens takes effect at once wherever the issuer verifies; a Gateway or MCP server in another process sees it at its next policy poll ([when access tokens stop working][identity-access]). Kernel refuses the token at once | Treat the edge window as one poll interval. Kernel-backed calls stop immediately |
| Login lockout is in memory | Failed sign-ins lock a user name for a doubling interval ([`throttle`][identity-tokens]), counted in the Kernel's memory; a Kernel restart clears it | Rate-limit `/auth/login` at the proxy too, and alert on repeated failures in the `authz` log (a refused sign-in carries `subDigest`, a digest of the submitted name) |
| Service-account assertions | An assertion is short-lived ([`assertionMaxTtlSec`][identity-tokens]) and single use, remembered in the store across restarts | Keep agent and app private keys on the host that owns them |
| Fleet-supplied names are rendered in an operator's session | Device, container, PDU and pool names come back from the fleet, and whoever can rename a device — or a spoofed device, or a third-party Worker plugin — chooses the string. The dashboard renders it inside a session that can command the fleet, so an HTML sink there is privilege escalation, not a display bug | Render fleet data as text. React escapes by default; outside JSX use `textContent` and `replaceChildren`, never `innerHTML` or `dangerouslySetInnerHTML`. In the UI workspace `npm run check:html-sinks` fails on one; it runs in `npm run fullcheck` and in CI, so a change that adds a sink does not merge. Treat your own app's components as in scope — MDK only covers what it ships |
| Exported fleet data opens in a spreadsheet | A CSV export carries device-reported text, a serial or a name, and a spreadsheet runs a cell that starts with `=` as a formula. `toCsv`, `toCsvColumns`, and `downloadCsv` in `@tetherto/mdk-ui-foundation` write a string starting with `=`, `+`, `-`, `@`, a tab, or a carriage return with a leading `'`, so it opens as text; numbers are left as they are | Build exports with those helpers rather than joining strings by hand. A CSV an app writes some other way needs the same guard |
| An agent answer is attacker-reachable text | Device, container and pool names, log lines and tool results all reach the model's context, and anyone who can rename a device can write into it. `@tetherto/mdk-ui-agent` renders answers as markdown with raw HTML off, and never fetches an image: `![](https://…)` would otherwise be a GET the browser issues unprompted, carrying whatever the model put in the URL out of the operator's authenticated session. It is shown as a placeholder naming the host instead | Treat a link or an image in an answer as something an attacker may have chosen. Keep the agent's service account read-only and its writes approval-gated, which is what stops an injected instruction becoming a device command |
| Chat history lives in the browser | The Gateway keeps no transcripts, so `@tetherto/mdk-ui-agent` persists them to `localStorage`: fleet names, pool identifiers, and the head of each tool result. It is kept per sign-in: a reload and a token refresh keep it, and a sign-out removes it from every tab of that sign-in, so a sign-out leaves nothing for the next user of a shared workstation | Sign out rather than closing the tab; a session left standing is readable by whoever sits down next, transcript and all, and a reload brings both back while the Gateway session lasts |

## Decision cheat sheet

| Decision         | Suggested production choice    | Demo-only choice                              |
| ---------------- | ------------------------------ | --------------------------------------------- |
| Topology         | Microservices over DHT, three networks (operator / backend / devices) | Single process on loopback |
| Kernel admission | Allowlist of persistent Gateway, MCP and app runtime keys; trusted-keys dir on one machine | In process through `mdk run` |
| Worker access    | Backend network only, `allowedKeys` holding only the Kernel client key | `allowAll` on a throwaway local Worker |
| Policy           | `spec.rbac` from `mdk rbac init`, narrow roles bound by group, reviewed like code | One `admin` binding |
| User identity    | `mdk user add --admin` for the first operator, Gateway `/auth/*`, TLS | Plain HTTP on loopback |
| Writes           | Approval-gated for fleet changes; voters hold `devices: write` on the targets | Direct `command.request` as an admin |
| UI               | HTTPS, `passwordAuth()`, route guards | Vite proxy, `noAuth()` on fixtures |
| MCP / agent      | Loopback, one service account per agent, read-only role, human approval | Disabled |
| Secrets          | Secret manager into the process, `.mdk/` and stores `0700` | Example `admin` passwords |

## Next steps

- [Security boundaries][security-boundaries]: what each layer trusts, and what it does not
- [Control plane][control-plane]: read path, direct command, and approval-gated write
- [RBAC policy model][rbac]: rule shape, subjects, and the full vocabulary
- [Token issuer][identity]: access and refresh tokens, sessions, and when tokens stop working
- [Access policy commands][cli-access-policy]: `mdk rbac init`, `apply` and `show`
- [Create the first operator and sign in][first-operator]: `mdk user add --admin`, the dashboard, `POST /auth/login` and `mdk login`
- [Users and service accounts][cli-users]: `mdk user passwd`, `disable`, `remove`, and `mdk sa` for agents
- [Route rules in app controllers][app-auth]: `verb`, `resourceName`, and `req._info`
- [Deployment topologies][deployment-topologies]: this blueprint assumes microservices; local and single-process are smaller footprints
- [Hosted-site reference configuration][hosted-site]: two profiles and one settings table
- [Security policy][security-policy]: report product vulnerabilities through a private advisory, not a public issue

## Links

[security-boundaries]: ../../concepts/security-boundaries.md
<!-- docs@tether.io: security-boundaries → concepts/security-boundaries -->

[control-plane]: ../../concepts/control-plane.md
<!-- docs@tether.io: control-plane → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/control-plane.md -->

[deployment-topologies]: ../../concepts/deployment-topologies.md
<!-- docs@tether.io: deployment-topologies → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/deployment-topologies.md -->

[hosted-site]: ../deployment/hosted-site.md
<!-- docs@tether.io: hosted-site → guides/deployment/hosted-site -->

[app-auth]: ../gateway/apps.md#auth-and-permissions
<!-- docs@tether.io: app-auth → guides/gateway/apps#auth-and-permissions -->

[apps-read-contract]: ../gateway/apps.md#read-hardware-data
<!-- docs@tether.io: apps-read-contract → guides/gateway/apps#read-hardware-data -->

[worker-store-services]: ../../../backend/core/mdk-worker/README.md#store-services
<!-- docs@tether.io: worker-store-services → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#store-services -->

[write-actions]: ../gateway/write-actions.md
<!-- docs@tether.io: write-actions → guides/gateway/write-actions -->

[security-policy]: ../../../SECURITY.md
<!-- docs@tether.io: security-policy → https://github.com/tetherto/mdk/blob/v1.0.0/SECURITY.md -->
[releases-support]: ../../reference/releases.md#where-fixes-ship
<!-- docs@tether.io: releases-support → reference/releases#where-fixes-ship -->

[worker-runtime]: ../../../backend/core/mdk-worker/README.md#caller-allowlist
<!-- docs@tether.io: worker-runtime → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk-worker/README.md#caller-allowlist -->

[kernel-command-dispatcher]: ../../../backend/core/kernel/README.md#commanddispatcher
<!-- docs@tether.io: kernel-command-dispatcher → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#commanddispatcher -->

[kernel-action-manager]: ../../../backend/core/kernel/README.md#actionmanager
<!-- docs@tether.io: kernel-action-manager → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#actionmanager -->

[kernel-admission]: ../../../backend/core/kernel/README.md#caller-admission-and-authorization
<!-- docs@tether.io: kernel-admission → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#caller-admission-and-authorization -->

[write-command-log]: ../../../backend/core/kernel/README.md#write-command-log
<!-- docs@tether.io: write-command-log → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#write-command-log -->

[kernel-worker]: ../../../backend/core/kernel/README.md#kernel--worker
<!-- docs@tether.io: kernel-worker → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/kernel/README.md#kernel--worker -->

[trust-and-admission]: ../../../backend/core/mdk/README.md#trust-and-admission
<!-- docs@tether.io: trust-and-admission → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mdk/README.md#trust-and-admission -->

[rbac]: ../../../backend/core/rbac/README.md
<!-- docs@tether.io: rbac → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/rbac/README.md -->

[rbac-vocabulary]: ../../../backend/core/rbac/README.md#vocabulary
<!-- docs@tether.io: rbac-vocabulary → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/rbac/README.md#vocabulary -->

[identity]: ../../../backend/core/identity/README.md
<!-- docs@tether.io: identity → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/identity/README.md -->

[cli-access-policy]: ../../reference/command-line/cli.md#mdk-rbac
<!-- docs@tether.io: cli-access-policy → reference/command-line/cli#mdk-rbac -->

[cli-users]: ../../reference/command-line/cli.md#auth
<!-- docs@tether.io: cli-users → reference/command-line/cli#auth -->

[cli-security-checks]: ../../reference/command-line/cli.md#security-checks
<!-- docs@tether.io: cli-security-checks → reference/command-line/cli#security-checks -->

[first-operator]: create-the-first-operator.md
<!-- docs@tether.io: first-operator → guides/security/create-the-first-operator -->

[mcp-agents]: ../../../backend/core/mcp/README.md#ai-agents-and-the-mcp-server
<!-- docs@tether.io: mcp-agents → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/mcp/README.md#ai-agents-and-the-mcp-server -->

[ui-sessions]: ../../../ui/packages/ui-foundation/README.md#sessions
<!-- docs@tether.io: ui-sessions → https://github.com/tetherto/mdk/blob/v1.0.0/ui/packages/ui-foundation/README.md#sessions -->

[auth-allowlist-example]: ../../../examples/mvp-site/backend/auth-allowlist.example.js
<!-- docs@tether.io: auth-allowlist-example → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/backend/auth-allowlist.example.js -->

[gateway-security]: ../../../backend/core/gateway/README.md#security-model
<!-- docs@tether.io: gateway-security → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md#security-model -->

[app-route-errors]: ../../../backend/core/gateway/docs/http-api.md#errors-on-every-app-route
<!-- docs@tether.io: app-route-errors → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/docs/http-api.md#errors-on-every-app-route -->

[gateway-http-api]: ../../../backend/core/gateway/docs/http-api.md
<!-- docs@tether.io: gateway-http-api → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/docs/http-api.md -->

[gateway-config]: ../../../backend/core/gateway/README.md#configuration
<!-- docs@tether.io: gateway-config → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/gateway/README.md#configuration -->

[identity-sessions]: ../../../backend/core/identity/README.md#sessions-end-when
<!-- docs@tether.io: identity-sessions → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/identity/README.md#sessions-end-when -->

[identity-access]: ../../../backend/core/identity/README.md#access-tokens-stop-working-when
<!-- docs@tether.io: identity-access → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/identity/README.md#access-tokens-stop-working-when -->

[identity-tokens]: ../../../backend/core/identity/README.md#tokens
<!-- docs@tether.io: identity-tokens → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/identity/README.md#tokens -->

[run-avalon]: ../miners/run-avalon-worker.md
<!-- docs@tether.io: run-avalon → guides/miners/run-avalon-worker -->

[run-bitdeer]: ../containers/run-bitdeer-worker.md
<!-- docs@tether.io: run-bitdeer → guides/containers/run-bitdeer-worker -->

[private-dht]: ../deployment/private-dht.md
<!-- docs@tether.io: private-dht → guides/deployment/private-dht -->

[run-whatsminer]: ../miners/run-whatsminer-worker.md
<!-- docs@tether.io: run-whatsminer → guides/miners/run-whatsminer-worker -->

[run-antminer]: ../miners/run-antminer-worker.md
<!-- docs@tether.io: run-antminer → guides/miners/run-antminer-worker -->

[mvp-site-example]: ../../../examples/mvp-site/README.md
<!-- docs@tether.io: mvp-site-example → https://github.com/tetherto/mdk/blob/v1.0.0/examples/mvp-site/README.md -->

[mdk-client]: ../../../backend/core/client/README.md
<!-- docs@tether.io: mdk-client → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md -->

[node]: https://nodejs.org/
<!-- docs@tether.io: external link — preserve URL -->

[node-version]: ../../reference/setup/environment.md#nodejs-support
<!-- docs@tether.io: node-version → reference/setup/environment#nodejs-support -->

[env-vars]: ../../reference/setup/environment.md#variables-in-mdkyaml
<!-- docs@tether.io: env-vars → reference/setup/environment#variables-in-mdkyaml -->

[env-file]: ../../reference/setup/environment.md#write-a-value-in-env
<!-- docs@tether.io: env-file → reference/setup/environment#write-a-value-in-env -->
