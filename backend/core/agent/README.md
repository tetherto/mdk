# @tetherto/mdk-agent

A conversational operator agent for MDK: a small library + CLI that answers plain-language
questions about a mining fleet. It runs on a **local** model (QVAC) and calls **MDK fleet
tools over MCP** — it never invents fleet data, and write actions require human approval.

The model routes and narrates; the tools compute. Nothing leaves the machine.

> [!NOTE]
> This page is reference: the model, the CLI flags, the capability budgets, and the session-store contract. For a
> walkthrough that runs it end to end, see [Run the agent as a standalone CLI](../../../docs/guides/agent/run-standalone.md).
> Behind the Gateway, the [`@tetherto/mdk-app-agent`](https://github.com/tetherto/mdk-app-agent) app serves this agent
> as a chat API instead; the [agent guide chooser](../../../docs/guides/agent/index.md) covers both paths, and the
> [supported apps reference](../../../docs/reference/apps/supported-apps.md#availability) says how to install that app.

## Prerequisites

- Node.js [>= 24](../../../docs/reference/setup/environment.md#nodejs-support)
- npm 11 ([< 12](../../../docs/reference/setup/environment.md#why-npm-stays-below-12))
- A GPU

> [!NOTE]
> QVAC uses **Metal on macOS** and **Vulkan 1.4+ on Linux and Windows** — never CUDA.
> On macOS and Linux, a missing GPU backend falls back to CPU (slower but workable); on Windows
> the addon loads Vulkan even for CPU inference, so a pre-1.4 runtime fails the load outright.
> The CLI checks this at startup: in managed mode it warns when Vulkan shows no GPU, or only one older than 1.4, and in
> either mode it warns when the model generates slower than a GPU would.

- Dependencies installed — a single root `npm install` (or `npm run setup`) covers the whole
  monorepo, this package included; `backend/core/agent` is a root workspace member, and running
  `npm install` from inside it instead rewrites the whole install graph rather than using it

> [!NOTE]
> Managed mode, the default, starts the model on this machine and needs `@qvac/cli` installed next to the agent, at
> the version [`package.json`](package.json) names under `peerDependencies`. The root install leaves it out, since a
> run against a server with `--base-url` never needs it. The first managed start downloads the model (~2.5 GB).

## Quickstart

Boot the demo fleet of the [MVP site example](../../../examples/mvp-site/README.md), MDK's example mining site, and start the CLI. It starts the
model itself:

```bash
node bin/mdk-agent.js --model qwen3-4b --mcp-url http://127.0.0.1:3101/mcp
```

[Run the agent as a standalone CLI](../../../docs/guides/agent/run-standalone.md) walks through
installing the model runtime and starting the demo fleet the command assumes, plus the REPL it opens.

## Flags

Malformed values (an empty `--model`, a non-numeric `--rpm`, a contradictory `--mode managed --base-url`), an unknown flag,
or an argument that is not a flag at all (`-mcp-url`, a dropped `--`) stop the agent before it connects to anything, so a
typo cannot fall back to a default silently. `--help` lists every flag, including the `--battery` flag covered further down.

| Flag           | Status   | Type      | Default    | Description                                                 |
| -------------- | -------- | --------- | ---------- | ----------------------------------------------------------- |
| `--model`      | Required for a hosted provider | `string` | `qwen3-4b` | Model id served by QVAC, the floor the budgets assume. Managed mode serves `qwen3-4b` as QVAC's `QWEN3_4B_INST_Q4_K_M`. |
| `--provider`   | Optional | `string`  | `qvac`     | `qvac`, `openai`, or `openai-compatible` with an explicit `--base-url` |
| `--mode`       | Optional | `string`  | `managed`, or `external` with `--base-url` | `managed` starts the model on this machine; `external` talks to `--base-url` |
| `--base-url`   | Optional | `string`  | None, or `http://127.0.0.1:11500/v1` with `--mode external` | A QVAC server, such as a shared inference machine, or the hosted endpoint |
| `--api-key`    | Optional | `string`  | None       | Hosted key, or the key a shared QVAC server requires; read only if the [environment variable](#talking-to-a-hosted-model) isn't set |
| `--rpm`        | Optional | `number`  | Unpaced    | Cap requests per minute against a hosted endpoint that rate limits |
| `--capability` | Optional | `string`  | `small`, or `large` for a hosted provider | Which tools are admitted and what a turn may spend |
| `--max-steps` | Optional | `number`   | From the capability | Override the step budget                           |
| `--max-output-tokens` | Optional | `number` | From the capability | Override the token budget                    |
| `--mcp-url`   | Optional | `string`   | None      | MCP tool server; omit for plain grounded chat, no tools      |
| `--mcp-credential` | Optional | `string` | None | Service-account credential file `mdk sa add` wrote; signs the agent in to `--mcp-url` (needs `--gateway-url`) |
| `--gateway-url` | Optional | `string` | None     | The Gateway the credential signs in at (`POST /auth/token`)  |
| `--mcp-token` | Optional | `string`   | None      | A fixed access token, read only if `MDK_AGENT_MCP_TOKEN` isn't set |
| `--eval`      | Optional | `boolean`  | Off       | Run the eval battery instead of the REPL (needs `--mcp-url`) |
| `--reps`      | Optional | `number`   | `1`       | Repetitions per question; 3+ exposes unstable routing        |
| `--only`      | Optional | `string`   | All       | Restrict the run to case ids containing this string          |
| `--tag`       | Optional | `string`   | All       | Restrict the run to cases carrying this tag                  |
| `--concurrency` | Optional | `number` | `1`       | Run this many cases at once; 6 is ~4x faster                 |
| `--out`       | Optional | `string`   | None      | Write the JSON report to this path                           |
| `--battery`   | Optional | `string`   | `eval/battery.json` | Run another question set instead of the frozen battery |
| `-h`, `--help` | Optional | `boolean` | Off       | List every flag and exit                                     |

## Talking to a hosted model

The same tools and the same contract, against any endpoint that speaks the OpenAI chat API.
Useful as a control: a low battery score against a local model is ambiguous between a wrong tool
contract and a model that is too small, and a frontier model separates the two.

```sh
export OPENAI_API_KEY=sk-…
node bin/mdk-agent.js --provider openai --model gpt-5.5 --mcp-url http://127.0.0.1:3101/mcp

# any other endpoint that speaks the same protocol
export MDK_AGENT_API_KEY=…
node bin/mdk-agent.js --provider openai-compatible \
  --base-url https://generativelanguage.googleapis.com/v1beta/openai --model gemini-3-pro
```

**The key is read from the environment first, and only then from `--api-key`.** An argument is
visible to every other process on the box via `ps` and lands in shell history, so the flag exists
for convenience, not as the recommendation. `--provider openai` reads `OPENAI_API_KEY`; every
other endpoint reads `MDK_AGENT_API_KEY`.

Prompts and tool results leave the site for the endpoint's host. The CLI says so at startup —
with the local model nothing leaves, and that difference should not have to be inferred.

If the endpoint rate limits, `--rpm 30` paces requests; retries follow the endpoint's own
`Retry-After` rather than a guess. A 429 at startup is reported and treated as reachable, since
it is the endpoint answering on a valid key for a model it recognizes.

## Capability

One knob decides two things: which tools a model is shown, and what a turn of it may spend.
They are the same judgment — a model trusted with harder tools is trusted to take more steps
to use them.

| Capability | Steps | Output tokens |
| ---------- | ----- | ------------- |
| `small`    | 6     | 2048          |
| `mid`      | 8     | 4096          |
| `large`    | 10    | 8192          |

`small` is budgeted for the 4B this agent was measured on, which is also the floor: the tool
loop asks for JSON on demand and a sub-billion model does not reliably produce it.

**Nothing is inferred from the model name.** An alias, a fine-tune or a local tag says nothing
about what is behind it, and guessing upward is the direction that produces runaway turns — so a
bigger local model is declared with `--capability mid`, never detected. A hosted endpoint is the
one exception, and it is read from the provider rather than the name, because reaching for one
is already the decision to use a frontier model.

A step is one model call, not one tool call: the answer costs a step of its own. A question that
fans out over the whole fleet does not fit any of these numbers and belongs in a tool that fans
out internally, not in a larger budget.

## Measuring the agent

The battery asks the questions an operator asks, and scores routing, the answer, the result
contract and the approval gate on each. Expectations are read from the live fleet at run time,
so it works against any site.

```sh
node bin/mdk-agent.js --model qwen3-4b --mcp-url http://127.0.0.1:3101/mcp \
  --eval --reps 2 --concurrency 6 --out eval-report.json
```

259 questions × 2 reps takes about twenty minutes at `--concurrency 6`, and over an hour
without it. Use `--tag rank` or `--only decline-` while iterating.

It exits non-zero on any failure. A new tool ships with a passing report — see
[docs/TOOLS.md](docs/TOOLS.md) for the authoring pipeline. [Evaluating the agent](docs/EVALUATION.md)
covers how a run is scored, gated against a baseline, and compared across models.

## Beyond single questions

The battery opens a fresh session per question, so two things it cannot reach have their own
runners. Both need the model and an MCP server up, and neither is part of `npm test`.

```sh
node eval/threads.mjs    # 264 operator conversations, 1018 turns, one session per thread
node eval/latency.mjs    # where a turn's time goes: model, tools, time to first token
```

[`threads.mjs`](./eval/threads.mjs) is what a conversation exposes and a single question does not: pronouns and
back-references, an action following a question, and drifting out of scope mid-thread. It
writes a transcript per turn and flags device ids an answer names that the turn's tools never
returned — which is how "does it hallucinate" becomes a number rather than an impression.

> **WSL note:** if you run the agent inside WSL while the model runs on Windows, use
> [`./run.sh`](./run.sh) instead of `node` — it forces the native Linux node the deps were built with.

## Without the demo

Point `--mcp-url` at any MCP server that exposes MDK-style tools, or omit it entirely for a
plain grounded chat against the model with no fleet access.

### Sign in to an MCP server that checks agents

`mdk run mcp` checks every agent against `spec.rbac` and answers `401` to a request without an access token. Give the
agent [its own service account and a role](../../../docs/guides/agent/connect-over-mcp.md), then point it at the credential and the stack's Gateway:

```sh
node bin/mdk-agent.js --mcp-url http://127.0.0.1:3947/mcp \
  --mcp-credential <project>/.mdk/credentials/agents/operator-agent.json --gateway-url http://127.0.0.1:3847
```

The agent signs in at the Gateway, sends its access token on every MCP request, and renews it before it expires. When the
MCP server answers `401` to its token, the agent signs in again and sends the request once more.

For a quick test, `MDK_AGENT_MCP_TOKEN=$(npx mdk sa token operator-agent)` sends a fixed token instead. It lasts 10 minutes by default,
and a `401` against it is final: the agent doesn't renew it or retry.

`createAgent` takes the same settings under `mcp`:

| Field                  | Status   | Type     | Description                                                                          |
| ---------------------- | -------- | -------- | ------------------------------------------------------------------------------------ |
| `url`                  | Required | `string` | Streamable HTTP endpoint, e.g. `http://127.0.0.1:3947/mcp`                           |
| `credential.file`      | Optional | `string` | Credential file `mdk sa add` wrote, relative to the working directory                |
| `credential.gatewayUrl` | Optional | `string` | Gateway the account signs in at, e.g. `http://127.0.0.1:3847`; required with `credential` |
| `token`                | Optional | `string` | A fixed access token, for a short test; not with `credential`                       |

> [!NOTE]
> The CLI keeps the default `strictToolGating`, so it lists the tools `mdk run mcp` generates from app routes but
> skips them as not agent-enabled. The [agent app on the Gateway](../../../docs/guides/agent/gateway-deployment.md) admits them with
> `strictToolGating: false`.

### Wait for the model

`agent.waitReady()` resolves with the milliseconds the model took to answer. It rejects when the model doesn't answer
within `timeoutMs` (default 12 minutes on `qvac`, 90 seconds on a hosted provider), and at once when the server refuses
the model, such as an unknown model id. On `qvac`, pass `onWarning` to hear what would make the model slow: in managed
mode, a host whose Vulkan shows no GPU, or only GPUs older than 1.4 (not checked on macOS, where QVAC uses Metal), and
in either mode, a generation speed below the provider's `minTokensPerSecond` (default `10`). Without `onWarning`,
neither check runs. On a hosted provider, a rate-limited answer (HTTP 429) counts as ready: `waitReady` resolves, and
calls `onRateLimited` with the reason if you pass it.

```js
const ms = await agent.waitReady({ onWarning: (why) => console.warn(why) })
```

### Approve a write, and say who approved it

A write tool pauses the turn with a `pending_approval` event, and the consumer answers through the turn's `.next()`:

| Answer                                | Effect                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `true`                                | The write runs                                                         |
| `{ approved: true, by: '<operator>' }` | The write runs, and `by` goes with that one tool call as MCP request metadata |
| `false` or `{ approved: false }`      | Rejected: the write does not run                                       |
| `null`, `undefined`, or an object without a boolean `approved` | No decision: the write does not run                |

`by` is made one line (each run of whitespace becomes a space), trimmed and cut to 256 characters, and a blank or
non-string `by` is ignored. It travels as the call's
`_meta: { 'x-mdk-approval': { by } }`, which [`@tetherto/mdk-mcp`](../mcp/README.md) passes on for the agent's verified
service account, so the Kernel's [write-command log](../kernel/README.md#write-command-log) records the operator, as reported,
beside the agent that asked.

## The KV cache

`qvac serve` caches each conversation's attention state in `~/.qvac/kv-cache` on the machine that serves the model, which
is what lets a follow-up model call skip prefill. The server bounds that directory itself: past 4 GiB it evicts the least
recently used conversation, and it drops any entry idle for 24 hours. Evicting a live entry is safe: the next turn misses the
cache and prefills again, costing latency and never correctness.

That bound comes from the server, so a shared machine needs a `qvac serve` at least as new as the `@qvac/cli` version
[`package.json`](package.json) names under `peerDependencies`.

Each session sends its id as the `x-qvac-kv-cache-key` header, so the server keeps one cache per conversation. Without
it, every model call after a tool result misses the cache and prefills the whole prompt again. A hosted provider gets no
header.

## Where conversations live

A CLI holds one conversation in a variable and exits. A gateway serves many people across many
requests and has to find a conversation again between them, so history lives in a **session
store** behind an interface a Redis or SQL implementation can satisfy.

```js
const agent = await createAgent({
  provider,          // required: QVAC or hosted provider
  mcp,               // optional: { url, credential?: { file, gatewayUrl } } or { url, token? } of a Streamable HTTP MCP server
  charter,           // optional: custom standing instructions (alias: system)
  charterVersion,    // optional: version stamp (default 'v2', or 'custom' for overrides)
  strictToolGating,  // optional: small-model gating; default true (false admits standard MCP tools)
  capability,        // optional: 'small' | 'mid' | 'large' (default 'small', or 'mid' when strictToolGating: false)
  store              // optional: default MemorySessionStore
})

const session = await agent.createSession({ userId, metadata })
const resumed = await agent.resumeSession(id, { userId })   // null if gone, expired, or not theirs
```

Nothing is required to use it. Left out, the agent creates a `MemorySessionStore` — correct for
one process and no use beyond it: a restart loses every conversation, and two instances share
none. The CLI needs no configuration and works as before, with one visible change: a session id
is now a uuid rather than `sess_001`, and that is printed at startup and in `/info`.

Set `charter` to override the built-in standing instructions; it must be a non-empty string when
set, and omitting it keeps the built-in charter.

**`resumeSession` requires the `userId` of whoever is asking, and there is no default.** A
session id travels in URLs an operator can see, so an id alone is not authority to read the
conversation behind it. A session belonging to somebody else returns `null`, exactly like one
that never existed — telling those apart would confirm the id exists, which is the thing the
check protects.

**The contract a persistent implementation satisfies.** Four rules, each of them a way the
in-memory version could otherwise be more forgiving than the real one — and so let a bug pass
locally that only appears in production:

| Method                         | Returns                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| `create({ userId, metadata })` | Record: throws without a `userId`                                 |
| `get(id)`                      | Record or `null` — **`null` for expired and never-existed alike** |
| `save(record)`                 | The stored record, trimmed and re-stamped. Throws `err.code === 'SESSION_GONE'` for an id it does not hold |
| `delete(id)`                   | Whether there was anything to remove                              |
| `listByUser(userId)`           | Live records, newest first                                        |
| `sweep()`                      | How many expired records it reclaimed                             |

1. **Every method is async.** A `Map` does not need it; a network round trip does, and callers
   written against a synchronous store all break the day it is not one.
2. **Records handed out are copies.** Return the live object and `record.messages.push(...)`
   silently writes to the store here and silently writes to nothing over a network.
3. **An expired session is indistinguishable from one that never existed** — from `get` and from
   `delete` alike — and `save` against an expired id fails rather than resurrecting a conversation
   the system already discarded. That failure carries `code: 'SESSION_GONE'`, which is how a
   session tells "this conversation is over" from "this write did not land this time" and either
   detaches or retries. An implementation that omits the code gets the retry path forever.
4. **Expiry is lazy, on read.** Correctness never depends on `sweep()` having run — it only
   reclaims memory. Deliberately not a timer: a library that starts an interval nobody clears is
   a leak, and Redis returns 0 from it.

Expiry on read is enough for correctness and **not** enough for memory: a session nobody resumes
is never read, so it is never expired and never freed. The in-memory store therefore reclaims by
itself every `sweepEvery` creates (100 by default), and drops the expired records `listByUser`
walks past. `sweep()` remains for a host that would rather schedule it — and a persistent store
with native expiry can return 0 from it and do nothing.

Writes are last-one-wins. Serializing concurrent writes to one session belongs to the caller —
a gateway knows about requests and users; a store does not.

Defaults are **30 minutes idle**, reset by every write so an active conversation never dies
under the operator, and **200 messages**, a memory guard rather than the model's context window.
Trimming keeps the newest and never leaves the history opening on an assistant turn, since a
reply whose question has been dropped reads as something the model said unprompted.

## Directory layout

```text
agent/
├── index.js                    # createAgent(config) — the entry point
├── src/
│   ├── charter.js               # The standing system prompt and its version
│   ├── session-store.js         # Where conversations live; the contract Redis/SQL must satisfy
│   └── eval.js                  # The battery runner, its expectation grammar and the report
├── eval/
│   ├── battery.json             # The questions themselves
│   ├── analyse.mjs              # Reads a run back: score, verify, curve, matrix, coverage, gate
│   ├── threads.mjs              # Multi-turn conversations, for what a single question cannot reach
│   ├── conversations.json       # The operator threads that harness replays
│   └── latency.mjs              # Where a turn's time actually goes
├── bin/
│   └── mdk-agent.js             # The CLI
├── docs/
│   ├── CONTRACT.md              # The event contract every consumer (CLI, gateway, UI) builds against
│   ├── TOOLS.md                 # The tool authoring contract MCP tools must satisfy to be shown to the model
│   └── EVALUATION.md            # How a battery run is scored, recorded, and interpreted
└── qvac-runtime/                 # Local-model config for `qvac serve` (qvac.config.json)
```

## Next steps

- [Run the agent as a standalone CLI](../../../docs/guides/agent/run-standalone.md): the walkthrough this
  page's Quick start assumes
- [Deploy the agent behind the Gateway](../../../docs/guides/agent/gateway-deployment.md): mount it as a chat
  API for an operator UI instead
- [Evaluating the agent](docs/EVALUATION.md): how a battery run is scored, recorded, and interpreted

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
