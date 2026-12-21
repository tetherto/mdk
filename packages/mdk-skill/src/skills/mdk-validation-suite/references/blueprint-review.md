# Site security blueprint review

The blueprint is `docs/guides/security/index.md`: the "What MDK enforces" table and Steps 1 to 8. The review checks that
the code still does what the blueprint says. It is read-only: never change code or docs to make a control match.

## Procedure

1. Read the blueprint end to end. List every claim the code can confirm or refute (a default, a refusal, a check order, a
   file permission). Skip claims about operator practice
2. For each claim, find the implementation (`file:line`) and the test that covers it. Start from the checklist below, but
   re-verify every pointer: line numbers drift between releases, and the blueprint may have gained claims
3. Mark each claim `MATCH` or `DRIFT`. A claim that holds only by default (an option can turn it off) is `MATCH (default)`,
   with the option named under edge cases
4. Re-verify every DRIFT by hand before writing it up: read the code path a default user takes, and check whether a test
   covers that path or only a non-default one
5. Check the local setups (`examples/mvp-site`, the benchmark harness) for deliberate deviations and list them; they are not
   drift, but the report must say they are not production settings

## `blueprint.json`

```json
{
  "method": "Optional: one paragraph on how the review ran (default text is used when omitted)",
  "controls": [
    { "control": "RBAC default deny, no superadmin", "status": "MATCH", "evidence": "`backend/core/rbac/lib/policy.js:8-12`" }
  ],
  "drifts": [
    { "title": "One line: what the blueprint says against what the code does", "details": ["The blueprint says ...", "The code ...", "Impact ...", "Fix ..."] }
  ],
  "edgeCases": ["Wording that is true only by default, or paths the blueprint does not mention"],
  "deviations": ["Benchmark harness: Gateway rate limit off (`lib/constants.js`)"]
}
```

`status` is `MATCH`, `MATCH (default)` or `DRIFT`. Each DRIFT control should have a matching entry in `drifts`.

## Starting checklist

Pointers are where each control lived when this list was written. Treat them as places to start reading.

| # | Control | Where to look |
| --- | --- | --- |
| 1 | RBAC default deny, no superadmin | `backend/core/rbac/lib/policy.js`, `validate.js` |
| 2 | Invalid policy refused, in-force policy kept | `rbac/lib/validate.js`, `store.js`, `kernel/lib/kernel.manager.js` |
| 3 | `mdk run` refuses a policy nobody can administer | `packages/cli/src/lib/runtime.ts`, `commands/run.ts` |
| 4 | Gateway: bearer + rbac on every app route, 401/403 before body validation | `gateway/workers/lib/plugin-adapter.js`, `authz.js` |
| 5 | Host allowlist loopback-only by default | `gateway/workers/lib/security.js` |
| 6 | Rate limit 300/min/IP, counted before auth | `security.js`, `http.node.wrk.js` |
| 7 | Helmet headers, 1 MiB body limit | `security.js` |
| 8 | `trustProxy` hop count refused, `true` discouraged | `security.js` |
| 9 | Gateway `r0.allow` empty by default | `gateway/config/facs/net.config.json.example` |
| 10 | Error bodies: only `ERR_*` / Fastify 4xx | `plugin-adapter.js` |
| 11 | Refresh cookie HttpOnly, SameSite=Strict | `gateway/workers/lib/auth-routes.js` |
| 12 | `authVerifier` refused in mdk.yaml | `packages/cli/src/lib/spec.ts` |
| 13 | Kernel admits nobody by default | `kernel/lib/transport/hrpc-listener.js` |
| 14 | Trusted-keys dir protected (owner, not writable by others) | `backend/core/mdk/lib/local-discovery.js` |
| 15 | `discovery.allowAnyWorker` off by default | `kernel.manager.js` |
| 16 | Service-account token bound to the transport key | `backend/core/identity/lib/verifier.js` (`bind: false` paths are edge cases) |
| 17 | Write-command log records refused attempts | `kernel/lib/transport/envelope-router.js` |
| 18 | Worker `allowedKeys` = Kernel client key only | `mdk-worker/lib/worker-runtime.js`, `packages/cli/src/lib/runtime.ts` |
| 19 | Worker `allowAll` off; `mdk run` never sets it | `worker-runtime.js`; grep `allowAll` in `packages/cli/src` |
| 20 | App runtime admits only Gateway/MCP keys | `backend/core/app-runtime/lib/runtime.js` |
| 21 | App service account limited to its grant; app and user both checked | `rbac/lib/app-grant.js`, `kernel/lib/authorizer.js` |
| 22 | `mdk validate app` fails on a missing or changed grant | `packages/cli/src/lib/rbac.ts` |
| 23 | MCP on 127.0.0.1, token required, static token/identity refused | `backend/core/mcp/server.js`, `cli/src/lib/spec.ts` |
| 24 | UI `passwordAuth()` keeps the access token in memory | `ui/packages/ui-foundation/src/auth/password-auth.ts`, `store/auth-store.ts` |
| 25 | `gatewayRedirectAuth` `requireState` defaults to true | `ui-foundation/src/auth/gateway-redirect-auth.ts` |
| 26 | `MdkProvider` default auth is `bearerTokenAuth()` | `react-adapter/src/provider/mdk-provider.tsx` |
| 27 | Bitdeer MQTT broker anonymous unless `mqttCredentials` | `workers/containers/bitdeer/src/device.js`, `lib/broker-auth.js` |
| 28 | Device passwords from env, unset `${VAR}` refused | `packages/cli/src/lib/spec.ts` |
| 29 | No committed keys or secrets | the security phase's tracked-file scan |

Control 24 is `MATCH (default)`: `passwordAuth()` defaults to a fresh in-memory `createAuthStore()`. An app that passes the
`authStore` singleton writes the token to `localStorage['mdk:auth']`, an edge case to record.

These deliberate deviations were recorded at 0.15.0. Confirm each one still holds before you report it:

- Benchmark harness: Gateway rate limit off, one `*`/`*` admin role bound to every service account, `allowAnyWorker: true`
  in DHT mode, per-run credentials written at 0600
- `examples/mvp-site`: shared demo password, mock miner passwords, Gateway over plain HTTP (bound to `127.0.0.1` unless
  `gateway.host` in `config/site.deploy.json` says otherwise), `allowAnyWorker: true` when `discovery: dht`, pool API keys
  falling back to mock keys
