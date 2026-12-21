# Identity

## Overview

`@tetherto/mdk-identity` is the token issuer behind every MDK caller, and the tools to verify what it issues. The Kernel runs one
`TokenIssuer`. Users sign in with a password, and service accounts (each app as `app:<name>`, each AI agent by name) sign in with
an assertion signed by their own Ed25519 key. Both get a short-lived access JWT and a refresh token that rotates on every use. The
Gateway, the MCP server and the Kernel verify access tokens against the issuer's JWKS, and
[`@tetherto/mdk-rbac`](../rbac/README.md) evaluates the identity in them.

- **EdDSA only.** Tokens are Ed25519-signed JWTs on `node:crypto`, with no `alg` negotiation, so `none` and key-confusion tricks fail.
- **Rotation with theft detection.** A refresh token works once. Presenting a used one revokes its whole session.
- **Credentials per instance.** A service account's private key stays in the instance that created it and never ships in a package.

## Usage

```js
const { TokenIssuer, createVerifier, identityFromClaims, createAssertion } = require('@tetherto/mdk-identity')

const issuer = new TokenIssuer({ bee })   // a Hyperbee sub with utf-8 keys
await issuer.ready()                      // loads or creates the signing key

await issuer.upsertUser({ name: 'qa-user@example.com', email: 'qa-user@example.com', groups: ['ops-team'], password })
const tokens = await issuer.login({ username: 'qa-user@example.com', password })
// { tokenType: 'Bearer', accessToken, expiresIn: 600, refreshToken, refreshExpiresIn }

await issuer.upsertServiceAccount({ name: 'app:ops-center', publicKey })   // 32-byte hex Ed25519 key
const assertion = createAssertion({ name: 'app:ops-center', privateKey: pem })
await issuer.token({ assertion, cnf: callerHrpcKey })   // tokens bound to that transport key

const verifier = createVerifier({ jwks: issuer.jwks() })                   // or the JWKS from `auth.jwks`
const identity = identityFromClaims(verifier.verify(tokens.accessToken))  // what the RBAC evaluator takes
```

A service account's credential is an Ed25519 key pair. `generateCredential()` makes one as `{ publicKey, privateKeyPem }`: the
public key as 32-byte hex, which `upsertServiceAccount` and `getKernel({ serviceAccounts })` take, and the private key as PKCS#8
PEM, which the account's client signs assertions with (`kernelCredential` on `@tetherto/mdk-client`). `publicKeyOfPrivate(pem)`
recovers the hex public key from a PEM, and `normalizePublicKey(key)` lowercases a hex or `Buffer` key, throwing
`ERR_IDENTITY_KEY_INVALID` when it is not a 32-byte Ed25519 key:

```js
const { generateCredential, publicKeyOfPrivate } = require('@tetherto/mdk-identity')

const { publicKey, privateKeyPem } = generateCredential()
await issuer.upsertServiceAccount({ name: 'operator-agent', publicKey })
publicKeyOfPrivate(privateKeyPem) === publicKey   // true
```

`ServiceAccountTokenSource` keeps a valid access token for an app runtime or agent: it signs in once, refreshes before expiry,
falls back to a new assertion when its session is revoked, and shares one renewal between concurrent callers. `privateKey` may
be a function returning the key, called at every sign-in, so a key rotated on disk takes effect without a restart. Its `request`
reaches the issuer: over HRPC through `@tetherto/mdk-client`, or over HTTP through a Gateway with `gatewayTokenRequest`, which
is how an AI agent outside the stack gets the token the MCP server asks for:

```js
const { ServiceAccountTokenSource, gatewayTokenRequest } = require('@tetherto/mdk-identity')

const source = new ServiceAccountTokenSource({ name: 'operator-agent', privateKey: pem, request: gatewayTokenRequest('http://localhost:3847') })
const headers = { authorization: `Bearer ${await source.getToken()}` }   // for POST /mcp
```

## Sign-in limits

- **Passwords** are hashed with scrypt at N=2^15, r=8, p=3 by default, one of OWASP's equivalent settings (the work of
  N=2^17, p=1 in a quarter of the memory). Override it with `scryptParams`. A password stored with other parameters is
  re-hashed with the current ones at the user's next successful sign-in.
- **Failed sign-ins** lock the user name out after `throttle.maxFailures` (default 5) for `baseLockSec` (30 s), doubling
  per further failure up to `maxLockSec` (900 s). Attempts still being checked count against the limit, so concurrent
  guesses cannot get more tries than sequential ones. The count lives in the Kernel's memory and is per name: anyone who
  knows a name can keep it locked out, so rate-limit `/auth/login` per client at the proxy too.
- **Concurrent checks** are capped by `hashing.maxConcurrent` (default 4) with `hashing.maxQueued` (64) waiting; beyond
  that a sign-in is refused with `ERR_IDENTITY_LOGIN_BUSY` instead of queuing without bound. A busy refusal (like a
  store error before the password is checked) does not count as a failed sign-in, so keeping the server busy cannot
  lock users out; the Gateway answers it `503` with `Retry-After`.
- **`identities: write`** creates and edits users (their groups and email included) and replaces service account keys,
  which together reach every role a binding grants: treat it as admin-equivalent (see the
  [RBAC vocabulary](../rbac/README.md#vocabulary)).

## Tokens

| Claim    | Value                                                                                         |
| -------- | --------------------------------------------------------------------------------------------- |
| `iss`    | The issuer name (`mdk` by default)                                                            |
| `aud`    | The audience (`mdk` by default)                                                               |
| `sub`    | The user name, or the service account (`app:<name>` or an agent name)                         |
| `kind`   | `user` or `serviceaccount`                                                                    |
| `email`  | Users only, when set                                                                          |
| `groups` | Users only, when set; rebuilt from the user record on every refresh                           |
| `cnf`    | `{ hrpc: <hex key> }` when the token is bound to an HRPC caller; it verifies only from that key |
| `azp`    | Delegated tokens only (`delegate()`): the service account it was handed to. It verifies only with that account as `presenter` |
| `iat`, `exp`, `jti` | Issue time, expiry (`accessTtlSec` later) and a random id                          |
| `ver`    | The subject's token version when the token was issued (see below)                             |

The header carries `kid`, the signing key's thumbprint. A retired signing key stays in the JWKS until the last token it signed
expires, then `prune()` drops it.

| Setting              | Default    | What it bounds                                 |
| -------------------- | ---------- | ---------------------------------------------- |
| `accessTtlSec`       | 600        | An access token's lifetime                     |
| `refreshTtlSec`      | 604800     | One refresh token's lifetime (7 days)          |
| `familyTtlSec`       | 2592000    | A session's absolute lifetime (30 days)        |
| `assertionMaxTtlSec` | 60         | The longest service-account assertion accepted |
| `delegateTtlSec`     | 60         | The longest a delegated token lives            |
| `throttle`           | 5, 30, 900 | Failures before lockout, first lock, longest lock (seconds) |

## Delegated tokens

`delegate({ token, to })` hands a signed-in user's authority to one app for one request, which is how an operator's
request reaches the Kernel through an app without the app ever holding the operator's own token. A service account's token
(an agent's) is delegated the same way, so it reaches the Kernel as `envelope.account` without the app ever holding the
agent's own token; the delegated token keeps `kind: 'serviceaccount'` and never stands in for a user. It takes a current user
or service account access token (not bound, not itself delegated) and a service account name `to` (`app:<name>`), and returns
`{ tokenType, accessToken, expiresIn }`: an access token for the same subject, with the same claims and token version, plus
`azp: <to>`. It has no refresh token and lives `delegateTtlSec` at most, never past the token it was traded for. Revoking the
user or service account revokes it at once, like any of their tokens.

A verifier accepts it only when called with `{ presenter: <to> }`; with no `presenter`, or another one, it is refused with
`ERR_IDENTITY_TOKEN_BINDING`. The Gateway and the MCP server never pass one, so they refuse it, and the Kernel passes the
caller's own identity only when it checks `envelope.actor` or `envelope.account`. The Kernel exposes it as the public `auth.delegate` action.

## Sessions end when

- The refresh token is reused, which revokes the whole session. Within `refreshReuseGraceSec` (10 s) of its use, while its
  successor is unused, a reuse instead gets that same successor (two clients refreshing at once); the successor is stored
  sealed under a key only the used token derives, and its next reuse revokes the session as usual
- The user's password changes, or the user is disabled or deleted
- The service account's key changes, or the account is deleted
- `logout` is called with one of its refresh tokens
- The session reaches `familyTtlSec`

## Access tokens stop working when

Each user and service account has a token version, stamped into its access tokens as `ver`. It changes when the password
changes, the user is disabled, their groups or email change, or the account gets a new key. `verify()` refuses a token whose
`ver` is not the subject's current one, or whose subject was deleted (`ERR_IDENTITY_TOKEN_REVOKED`), so these take effect at
once rather than when the token expires. A group or email change keeps the session: the next refresh issues a token with the
new claims.

This holds at once wherever the issuer itself verifies: every Kernel request, and a Gateway or MCP server in the Kernel's
process. A Gateway or MCP server in another process holds a copy of `tokenVersions()`, which the Kernel returns with the policy
on every `rbac.get` poll (5 s), so there a revoked token stops working within one poll; a token for a subject the copy does not
know yet triggers one extra poll before it is refused.

## Storage

The issuer keeps everything in one Hyperbee (the Kernel's `kernel-identity` sub-bee). Passwords are scrypt hashes, refresh tokens
are stored as SHA-256 digests, and signing keys are stored as private JWKs in the Kernel's local store.

| Key                        | Holds                                                  |
| -------------------------- | ------------------------------------------------------ |
| `meta/active-kid`          | The signing key in use                                 |
| `keys/<kid>`               | A signing key and when it retired                      |
| `users/<name>`             | Email, groups, password hash, disabled flag, token version |
| `sa/<name>`                | Kind (`app` or `agent`), public key, token version     |
| `family/<id>`              | A session: subject, expiry, binding, revocation        |
| `refresh/<id>`             | A refresh token's digest, session, expiry and use      |
| `subfam/<kind>/<sub>/<id>` | Index of a subject's sessions, for revocation          |
| `jti/<sa>/<jti>`           | A used assertion, until it expires (single use across restarts) |

## Errors

The Gateway's sign-in routes answer the login, assertion, and refresh codes over HTTP, with the
[statuses the Gateway HTTP reference declares](../gateway/docs/http-api.md#errors-the-operations-declare).

| Code                                | Fires when                                  | Fix           |
| ----------------------------------- | ------------------------------------------- | ------------- |
| `ERR_IDENTITY_INVALID_CREDENTIALS`  | A login names an unknown user, a disabled user, a user without a password, or the wrong password | Check the name and password |
| `ERR_IDENTITY_LOGIN_THROTTLED`      | A name failed `throttle.maxFailures` logins in a row (attempts still being checked count too); the lock doubles on each further failure | Wait the interval in the message  |
| `ERR_IDENTITY_LOGIN_BUSY`           | More sign-ins are being checked than `hashing.maxConcurrent` plus `hashing.maxQueued` | Retry shortly; rate-limit sign-in at the proxy |
| `ERR_IDENTITY_ASSERTION_INVALID`    | An assertion is malformed, names an unknown account, is signed by another key, has the wrong audience, lives too long, lacks `jti`, or was used before | Sign a fresh assertion with the account's registered key |
| `ERR_IDENTITY_REFRESH_INVALID`      | A refresh token is malformed or unknown      | Sign in again |
| `ERR_IDENTITY_REFRESH_REUSED`       | A used refresh token is sent again more than `refreshReuseGraceSec` (10 s) after its use, or after its successor was used; its session is now revoked. A reuse inside that window, while the successor is unused, gets the same successor instead | Sign in again; treat the token as leaked |
| `ERR_IDENTITY_REFRESH_REVOKED`      | The session was revoked (logout, reuse, password or key change, deletion) | Sign in again |
| `ERR_IDENTITY_REFRESH_EXPIRED`      | The refresh token or its session expired     | Sign in again |
| `ERR_IDENTITY_REFRESH_BINDING`      | A bound session is refreshed from another transport key  | Refresh from the caller that signed in |
| `ERR_IDENTITY_DELEGATE_INVALID`     | `delegate()` gets a token that is not a current, unbound, undelegated user or service account access token (expired, revoked, bound, delegated, or garbage), or a `to` that is not an app's service account name (`app:<name>`) | Delegate the user's or service account's own current access token, to the app's service account name |
| `ERR_IDENTITY_NOT_READY`            | The issuer is asked for a token before `ready()` has loaded or created its signing key | Await `ready()` before issuing tokens |
| `ERR_IDENTITY_PASSWORD_WEAK`        | A password is under 12 or over 1024 characters | Use a longer passphrase |
| `ERR_IDENTITY_USER_NAME_INVALID`    | A user name is empty, too long, or has characters outside `A-Z a-z 0-9 . _ @ + -`  | Rename the user |
| `ERR_IDENTITY_SA_NAME_INVALID`      | A service account is neither `app:<name>` nor a lowercase agent name | Rename the account  |
| `ERR_IDENTITY_KEY_INVALID`          | A public key is not 32-byte hex Ed25519, or a JWK is not Ed25519 | Pass the credential's public key  |
| `ERR_IDENTITY_EMAIL_INVALID`        | A user's `email` is set and is not a `name@host` string | Pass a valid address, or leave `email` unset          |
| `ERR_IDENTITY_GROUPS_INVALID`       | A user's `groups` is not an array of names of up to 128 characters that start with a letter or digit and hold only `A-Z a-z 0-9 . _ @ : + -` | Rename the groups |
| `ERR_IDENTITY_USER_INVALID`         | A user's `disabled` is set and is not a boolean  | Pass `true` or `false` |
| `ERR_IDENTITY_SA_LIST_INVALID`      | `syncServiceAccounts()` is called with a value that is not an array | Pass an array of `{ name, publicKey }`|
| `ERR_IDENTITY_STORE_BEE_REQUIRED`   | `TokenIssuer` is built without a Hyperbee    | Pass `{ bee }`   |
| `ERR_IDENTITY_JWKS_REQUIRED`        | `createVerifier()` is called without `jwks`  | Pass the issuer's key set, or a function that returns it |
| `ERR_IDENTITY_REQUEST_REQUIRED`     | `ServiceAccountTokenSource` is built without a `request` function  | Pass `request`, such as `gatewayTokenRequest(baseUrl)` |
| `ERR_IDENTITY_NO_REPLY`             | A token source's `request` resolves with no reply  | Check the transport behind `request`                  |
| `ERR_IDENTITY_ACTION_UNSUPPORTED`   | `gatewayTokenRequest()` is asked for an action other than `auth.token` or `auth.refresh`  | Use it only as a token source's `request`   |
| `ERR_IDENTITY_HTTP_<status>`        | The Gateway refuses a sign-in with a body that has no `message` string; `<status>` is the HTTP status | Check the Gateway URL and that it serves `/auth/token` |

### Access token verification

An access token that fails a check is refused with one of these codes. `verifyJwt()` throws most of them. The verifier from
`createVerifier()` adds `ERR_IDENTITY_TOKEN_BINDING` and the `kind` and `sub` conditions of `ERR_IDENTITY_TOKEN_CLAIMS`, and
`ERR_IDENTITY_TOKEN_REVOKED` comes from the issuer's own `verify()`, or from the Gateway's
[`remoteAuthority()`](../app-runtime/README.md#errors-in-the-gateway-helpers), which checks its copy of the token versions. A Gateway or MCP server answers `401` and records the code as the
`reason` of its [authorization decision](../gateway/README.md#security-model), so the code reaches the operator's log, not the
HTTP caller. An assertion that fails the same checks is reported as `ERR_IDENTITY_ASSERTION_INVALID`, with the code as its detail.

| Code                                | Fires when                            | Fix                 |
| ----------------------------------- | ------------------------------------- | ------------------- |
| `ERR_IDENTITY_TOKEN_MALFORMED`      | The token is not a string, is empty or over 8192 characters, lacks three base64url segments, or has a header or payload that is not a JSON object | Send the access token as issued  |
| `ERR_IDENTITY_TOKEN_ALG` | The header's `alg` is not `EdDSA`  | Use a token from this stack's issuer |
| `ERR_IDENTITY_TOKEN_TYPE`           | `verifyJwt()` is called with `typ` and the header's `typ` differs | Present a token of the type the verifier expects      |
| `ERR_IDENTITY_TOKEN_KEY_UNKNOWN`    | The key set has no key with the header's `kid` | Get a new token from the issuer |
| `ERR_IDENTITY_TOKEN_SIGNATURE`      | The signature does not verify against the key  | Get a new token from the issuer |
| `ERR_IDENTITY_TOKEN_CLAIMS`         | `exp` is not an integer, an `iat` that is present is not an integer or is more than `clockSkewSec` seconds in the future, `kind` is neither `user` nor `serviceaccount`, or `sub` is empty. With `maxLifetimeSec`, `iat` is missing or the lifetime is longer. | Get a new token from the issuer                       |
| `ERR_IDENTITY_TOKEN_EXPIRED`        | `exp` is `clockSkewSec` (30 by default) or more seconds in the past | Refresh, or sign in again                             |
| `ERR_IDENTITY_TOKEN_NOT_YET_VALID`  | An `nbf` that is present is not an integer, or is more than `clockSkewSec` seconds in the future | Check the clocks of the issuer and the verifier       |
| `ERR_IDENTITY_TOKEN_ISSUER`         | `iss` is not the expected `issuer` (`mdk` by default)  | Use a token from this stack's issuer |
| `ERR_IDENTITY_TOKEN_AUDIENCE`       | `aud` does not hold the expected `audience` (`mdk` by default) | Use a token issued for this audience |
| `ERR_IDENTITY_TOKEN_BINDING`        | The token is bound to an HRPC caller (`cnf.hrpc`) and is presented from another key, or with none; or it is a delegated token (`azp`) presented by anyone but the service account it was handed to, or anywhere but as that app's `envelope.actor` or `envelope.account` | Present the token from the caller that signed in; never use a delegated token as a caller's own |
| `ERR_IDENTITY_TOKEN_REVOKED`        | An access token's subject was deleted, or changed (password, disabled, groups, email, key) after it was issued | Refresh, or sign in again |

## Next steps

- [RBAC](../rbac/README.md): how the identity in a token is matched against `spec.rbac`
- [Kernel](../kernel/README.md): the `auth.*` and `identity.*` actions that run the issuer
- [CLI](../../../packages/cli/README.md): `mdk user` and `mdk serviceaccount` (alias `mdk sa`)
- [Site security blueprint](../../../docs/guides/security/index.md): provisioning identities and writing the policy that binds them

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
