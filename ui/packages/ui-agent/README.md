# @tetherto/mdk-ui-agent

The operator agent chat, as a drop-in for any MDK UI shell. Talks to the agent
app ([`@tetherto/mdk-app-agent`](https://github.com/tetherto/mdk-app-agent)) through the Gateway over SSE and renders its event
contract as a conversation.

## Install

```bash
npm install @tetherto/mdk-ui-agent @tetherto/mdk-react-devkit @tetherto/mdk-react-adapter @tetherto/mdk-ui-foundation zustand @tanstack/react-query react-hook-form zod
```

> [!NOTE]
> `@tetherto/mdk-react-devkit`, `@tetherto/mdk-react-adapter`, `@tetherto/mdk-ui-foundation`, and `zustand` are peer
> dependencies, as are `react` and `react-dom` 19. `@tanstack/react-query` is one through `@tetherto/mdk-react-adapter`,
> and `react-hook-form` and `zod` through `@tetherto/mdk-react-devkit`. A shell mounting the co-pilot already has all of
> them. They are peers because the panel reads the session the app signed in with (through
> `authStore` and the registry `mdkFetch` resolves, both module-scope state in ui-foundation), so it has to be given the
> app's copy and not one of its own. A second copy leaves the panel watching a store nobody signed into, with no error.

```tsx
// App.tsx — mounted once, at the app root
import { CoPilot } from '@tetherto/mdk-ui-agent'

<CoPilot />
```

```tsx
// main.tsx — alongside the devkit stylesheets
import '@tetherto/mdk-ui-agent/styles.css'
```

That is the whole integration. The shell template ships with both lines already in place, and mounts `<CoPilot />` only when
its app list names the agent app (`io.tether.agent`, exported as `AGENT_APP_ID`), so a dashboard without it shows no launcher. Delete them to remove it.

The backend half is a stack concern. [`@tetherto/mdk-app-agent`](https://github.com/tetherto/mdk-app-agent) is a public
repository but is **not published to npm**, so install it from the repository rather than by package name:

```bash
mdk add app github:tetherto/mdk-app-agent
```

That writes the `spec.apps` entry below into your `mdk.yaml`, `mount: /` included. Point it at an MCP server for the
fleet tools:

```yaml
spec:
  apps:
    - name: agent
      package: "@tetherto/mdk-app-agent"
      mount: /
      config:
        agent: { provider: { kind: qvac, model: qwen3-4b, baseURL: http://127.0.0.1:11500/v1 }, mcp: { url: http://127.0.0.1:3101/mcp, token: <token> } }
```

Port `3101` is the MCP tool server of the [MVP site example](../../../examples/mvp-site/README.md), MDK's example mining site. It takes a
fixed token, made on its first start in `examples/mvp-site/.site-data/mcp/token`: replace `<token>` with it. Against `mdk run mcp`, drop
`token` and [give the agent a service account](../../../docs/guides/agent/gateway-deployment.md#give-the-agent-a-service-account)
instead, or creating a session answers `503 ERR_AGENT_UNAVAILABLE`.

> [!IMPORTANT]
> The panel calls `/agent/sessions…` at the Gateway root. The Gateway serves an app under `/apps/<name>` unless its entry sets
> `mount`, so without `mount: /` every call answers `404`. `mdk onboard` writes `mount: /` for this app.

> [!IMPORTANT]
> The chat has no backend until [`@tetherto/mdk-app-agent`](https://github.com/tetherto/mdk-app-agent) is installed in the
> stack. The [supported apps reference](../../../docs/reference/apps/supported-apps.md#availability) covers where each app
> ships from. The panel renders without it: it opens and reports that the agent is not configured, and the
> [catalog demo](#demo) drives every state of a conversation against a stand-in gateway.

See [Running it all locally](#running-it-all-locally) for the whole chain from an
empty machine.

### Dev server

The Gateway sends no CORS headers, and its stream route hijacks the reply so a
CORS hook could not decorate it even if one existed. Proxy `/agent` to the
Gateway, next to `/auth` and `/api`:

```ts
server: { proxy: { '/agent': gatewayUrl } }
```

In production, serve the built UI from the Gateway's `staticRootPath` so the
calls stay same-origin.

## Surface

| Export             | What it is                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| `<CoPilot />`      | The docked overlay: a launcher in the corner that opens a 420×640 panel. Mount once at the app root.     |
| `<ChatUIEntry />`  | The same conversation as a full-height page. Default export too, so it drops into a lazy route registry. |
| `useAgentChat()`   | The one stateful hook — session, live turn, persistence. Everything below it is presentational.          |
| `useConversations()` | Binds the conversation store to React. |
| [`@tetherto/mdk-ui-agent/core`](./src/core/index.ts) | The headless half: contract types, SSE reader, transport, turn reducer, conversation store, and `AGENT_APP_ID` / `hasAgentApp` for a shell deciding whether to mount the co-pilot. No React — also reachable from the root package, since `.` re-exports everything here; the subpath just lets a consumer skip the components. |
| [`@tetherto/mdk-ui-agent/panel`](./src/components/co-pilot-panel.tsx) | `CoPilotPanel`, for building your own launcher around the panel body. |

All props are optional. Inside an `MdkProvider` the base URL and bearer token
come from the provider's auth seam. Outside one it falls back to relative URLs and
no token, which the agent routes answer with `401`, so mount it inside a provider.

Useful props: `title`, `status` (the line under the title), `toolLabels`,
`suggestions`, `placeholder`, `defaultOpen`, `position`, `idleTimeoutMs` /
`approvalIdleTimeoutMs` / `firstEventIdleTimeoutMs`, which override the idle windows
*Sockets that go quiet* describes.

### Suggested questions

The empty transcript says "Ask about your fleet", which is true and not much
help: the agent's tools come from whichever MCP server it is pointed at, so
*this package* cannot know what it can answer. The host can.

```tsx
<CoPilot suggestions={[
  'How is the site doing?',
  'Which miners are running hottest?',
  'How many miners are offline?',
]} />
```

Each is sent as if the operator had typed it. They appear under the empty-state
note only, so they never sit above a conversation already in progress, and they
are disabled while a turn is running, exactly as the composer is.
Nothing renders without them, so the default is unchanged.

Worth doing wherever the person at the keyboard did not configure the agent: a
public demo, a shared NOC screen, anyone's first week. Keep them short enough to
read at a glance and name things the tools actually return, or the first click
teaches the operator that the panel over-promises.

History is per browser, in `localStorage` — the Gateway keeps no transcripts. The
key carries the login it belongs to (`mdk-ui-agent:conversations:v1:<id>`), so two
tabs share it only while they are in the same sign-in, and each merges the other's
writes rather than overwriting them, since a lost transcript exists nowhere else.

It belongs to one sign-in, though, not to one person. A transcript holds fleet
names and the head of every tool result, so it is keyed by the sign-in's id, which
`passwordAuth` and the Gateway redirect mint
([`subscribeToSessionEpoch`](../ui-foundation/README.md#sessions)), and sign-ins
and sign-outs are read from the active auth store (`authStore` unless a provider
set another). A reload keeps it, and so does a token rotating, which is what a silent refresh does every few
minutes; signing out and in again, even as the same operator, starts empty. A
sign-out removes that sign-in's key, which empties every tab on it and stops them
saving. A browser shared between operators hands nothing over: a new sign-in reads
a key the previous one cannot name, and a sign-in through `passwordAuth` or the
Gateway redirect sweeps every other conversations key away, including anything
written before the key carried a login. A live turn is dropped and its
stream aborted along with the transcript. Supply `session` to
`createConversationStore` for a host whose sessions live somewhere other than the
auth store. A custom `AuthProvider` calls `beginSessionEpoch()` on sign-in and
`endSessionEpoch()` on sign-out; without them there is no id to key by, so every
sign-in, and every reload of a token held in memory, starts empty. Call
`conversationStore.getState().reset()` from your own sign-out if a provider writes
one operator's token straight over another's, since presence is the only signal a
rotating token gives. A store built per page
rather than the singleton holds listeners on the session and on `storage`: call
`destroy()` on it when its owner unmounts.

### Tool labels

Tools come from whichever MCP server the agent is pointed at, so no tool name is
hardcoded. Pass labels for the ones you know; anything else is humanized from its
identifier (`summarize_site` → `Summarize site`).

```tsx
<CoPilot toolLabels={{ summarize_site: 'Site status', act_device: 'Send command' }} />
```

## What it handles for you

The agent contract has sharp edges that are easy to miss when writing a client
against it. These are handled here, and each is pinned by a test:

- **One turn at a time.** A second message while a turn streams is a
  `409 ERR_AGENT_TURN_ACTIVE`, and a turn *paused on an approval* still holds the
  session busy. The composer stays disabled through both.
- **Approvals expire.** An approval nobody answers is auto-rejected server-side
  after `agent.approvalTimeoutMs` and the stream resumes on its own. The card
  disappears when the turn moves on, not only when the operator clicks.
- **Truncated streams.** The stream route hijacks the reply, so a failure after
  the headers are sent just closes the socket — no `error` frame, no `done`. An
  EOF with no terminal event is rendered as a failure rather than a turn that
  never ends.
- **Sockets that go quiet.** The Gateway sends no heartbeats, so a wedged agent or
  a half-closed proxy looks exactly like a turn still thinking, and the panel
  would stay busy until a reload. Silence past `STREAM_IDLE_TIMEOUT_MS` (30s) ends
  the turn. How much silence is normal is not constant across a turn, so that
  deadline applies *between* events only, and some phases get their own:
  `APPROVAL_IDLE_TIMEOUT_MS` (5min) while an approval is outstanding, where
  waiting on a human is the expected state, and `FIRST_EVENT_IDLE_TIMEOUT_MS`
  (120s) before the first event, where the model is still routing and has emitted
  nothing yet — a local thinking model measured 61s to its first event, so the
  between-events limit would have abandoned a healthy turn. 120s is the
  producer's own per-model-call budget, so the server always gives up first and
  says why. Override each per host with `idleTimeoutMs` /
  `approvalIdleTimeoutMs` / `firstEventIdleTimeoutMs`.
- **Sockets that go loud.** The sibling failure, which those deadlines cannot see:
  a producer that keeps sending but never writes the blank line ending a frame.
  Every read resolves promptly, so the idle clock is reset each time, while the
  reassembly buffer grows for as long as the socket stays open — a tab killed by
  an upstream reply, with nothing thrown and nothing rendered. A frame being
  assembled is capped at `MAX_FRAME_CHARS` (1,000,000), measured on the
  unterminated tail after complete frames are taken off, so a long answer — whose
  total length is unbounded by design — is never what trips it.
- **Stop.** A turn going visibly wrong is interrupted from the composer, and what
  streamed is kept — marked as stopped early, so half an answer never reads back
  as the whole one. A failed turn offers a retry rather than asking for the
  question again.
- **Unanswered tool calls.** A call the turn ended before hearing back from settles
  as `interrupted`: the outcome is unknown, which is neither the tick nor the
  error state, and a step left `running` would persist as a spinner that never
  resolves.
- **Inconsistent error body shapes.** The streaming route answers `{ statusCode, message }`
  with no `error` key, unlike every other route.
- **Stale sessions.** Sessions live in the Gateway's memory per process. A stored
  id 404s after a restart; the transcript still reads back and the next message
  mints a fresh session — and says so in the transcript, because the conversation
  that came before it is context the agent no longer has.
- **Leaked tool calls.** The agent's tool loop is prompt-based and classifies a
  reply as a tool call from its first character being `{`. A model that fences its
  JSON gets classified as prose, and the raw call reaches the operator as the
  answer. That is detected and labeled instead of dumped.

## Errors

[`@tetherto/mdk-ui-agent/core`](./src/core/index.ts) synthesizes the `ERR_AGENT_STREAM_*` codes itself when the transport
misbehaves; the Gateway route returns the rest.

| Code                          | Fires when                           | Fix                               |
| ----------------------------- | ------------------------------------ | --------------------------------- |
| `ERR_AGENT_UNAVAILABLE`       | `config.agent` is missing entirely, or the agent failed to construct (`503`) | An operator-facing failure — the Gateway wasn't configured or the agent couldn't start; check the app's own config |
| `ERR_AGENT_SESSION_NOT_FOUND` | The session id doesn't exist — commonly because the Gateway restarted and its in-memory sessions were lost (`404`) | Start a new session; the transcript still reads back locally |
| `ERR_AGENT_TURN_ACTIVE`       | A message or delete is sent to a session while its previous turn is still streaming or paused on an approval (`409`) | Wait for the current turn to finish, or decide its pending approval |
| `ERR_AGENT_APPROVAL_NOT_FOUND` | An approval decision is sent for an id that doesn't exist for that session — already decided, or never existed (`404`) | Confirm the approval card is still the current one; a stale one is a decision arriving after the turn already moved on |
| `ERR_AGENT_MESSAGE_TEXT_REQUIRED` | The message `text` sent to the Gateway is missing, not a string, or empty after trimming (`400`) | Don't send an empty message |
| `ERR_AGENT_STREAM_IDLE`      | No event arrived within the idle window for the current phase (`STREAM_IDLE_TIMEOUT_MS` mid-turn, `FIRST_EVENT_IDLE_TIMEOUT_MS` before the first event, `APPROVAL_IDLE_TIMEOUT_MS` while an approval is outstanding) | Usually a wedged agent or a half-closed proxy; retry the turn |
| `ERR_AGENT_STREAM_TRUNCATED` | The stream ended with no terminal event and no idle timeout fired — the socket closed on its own (a failure after the SSE headers were already sent, which arrives with no `error` frame and no `done`) | Retry the turn; what already streamed is kept |
| `ERR_AGENT_STREAM_OVERFLOW`  | The Gateway kept streaming without ever ending a frame, and the one being assembled passed `MAX_FRAME_CHARS` (1,000,000) | A broken producer or something rewriting the body in transit — no legitimate frame comes close; retry the turn, and check what sits between the browser and the Gateway |
| `ERR_AGENT_STREAM_EMPTY`     | The Gateway answered the message request without a readable stream body at all | An environment gap (a `fetch` polyfill without streaming body support) rather than an agent failure; check the runtime |

## Rendering

Answers render as GitHub-flavored Markdown once the turn finishes, and as plain
text while it streams — a half-written fence breaks the parser and re-parsing on
every token is wasted work. Raw HTML is deliberately not enabled, so untrusted
model output cannot inject markup. Do not add `rehype-raw`.

Everything `remark-gfm` can emit is styled — headings, quotes, rules, tables,
task lists, footnotes — because nothing constrains what the model answers with. A
link out of the document opens in a new tab rather than navigating the host app
away mid-conversation; an in-document fragment link (a footnote) stays in the
panel. An answer wrapped entirely in a ```markdown fence, a common model quirk, is
unwrapped rather than rendered as one code block. An answer long enough to bury
the transcript collapses behind a toggle once the turn settles.

**Images are never fetched.** `![](https://somewhere/x)` is a GET the browser
issues on its own, before the operator has read a word, and everything in the
model's context is attacker-reachable — a renamed miner, a pool response, a log
line. Text injected into any of them can end an answer with an image whose URL
carries whatever the model was just looking at, out of the operator's
authenticated session to a server of someone else's choosing. The panel renders a
placeholder naming the destination host instead, so the attempt is visible and
following it is a deliberate click in a new tab.

Fenced code is highlighted for `json`, `bash` and `yaml`, colored from the same
`--mdk-agent-*` tokens as the rest of the panel rather than from a highlight.js
theme. The grammar set is deliberately small: `rehype-highlight` would pull in
lowlight's 37-grammar `common` set, which measured 179 kB raw / 55 kB gzip against
the generated shell. Blocks carry a copy button where the Clipboard API is
available — it needs a secure context, and a Gateway on a site LAN is served over
plain http.

The panel is code-split behind the launcher, so a collapsed co-pilot costs the
host about 13 kB raw / 4.5 kB gzip; the transcript and its renderer arrive on
open. Nothing may import [`components/co-pilot-panel`](./src/components/co-pilot-panel.tsx)
statically from the root barrel — one static edge collapses the split for every consumer.

## Naming

`Co-pilot` is a placeholder pending a naming decision. Every user-visible string
derives from `AGENT_NAME` in [`src/branding.ts`](./src/branding.ts), so the rename is a one-line
change there; [`src/branding.test.ts`](./src/branding.test.ts) fails if a component hardcodes it.
The CSS prefix (`mdk-agent-*`) and the storage key deliberately do not carry the name, so
renaming breaks neither consumers' style overrides nor their stored history.

Per deployment, pass `title` instead of editing the constant.

## Styling

SCSS compiled into `@layer mdk`, BEM `mdk-agent-*` classes over `--mdk-color-*`
tokens. Every value indirects through a `--mdk-agent-*` variable, so the panel can
be rethemed without forking the stylesheet:

```css
:root { --mdk-agent-accent: #22afff; --mdk-agent-panel-width: 480px; }
```

Components do not import their own `.scss` — every partial is reached from
[`src/styles.scss`](./src/styles.scss), and `npm run check:styles` fails the build if one is not.

## Demo

[`ui/apps/catalog`](../../apps/catalog/README.md) → **Guides → Agent Co-pilot** drives every state of a conversation against a
stand-in gateway, so it runs with no backend.

## Running it all locally

Start these processes in order. See the [operator agent guides](../../../docs/guides/agent/index.md) for the topology diagram and
why order matters here: the agent connects to MCP once, when a session is created, so a panel opened before the tool
server is up gets `503 ERR_AGENT_UNAVAILABLE` instead of a session. The app tries the connection again on the next request,
so start the tool server and retry.

### 1. A model

Anything that speaks the OpenAI `/v1/chat/completions` API. QVAC is the
supported path — see
[serving the model](../../../docs/guides/agent/run-standalone.md#b-run-your-own-model-server).
Any other local server works too: the provider is pointed at a URL, not at a
vendor.

A 4B is the floor. The tool loop asks the model for JSON on demand, and below
that size it does not reliably produce it.

### 2. The fleet and its tools

```bash
cd examples/mvp-site
npm run setup         # first time — NOT npm install
npm run setup:config  # first time — writes config/devices.json and config/site.deploy.json
npm start             # kernel + workers + its own gateway :3000 + MCP tools on :3101, under PM2
```

`npm install` alone leaves it unbootable. The repo is a root npm workspace, but
`setup` also builds the UI toolkit ([`ui/`](../../README.md)) and installs [`examples/mvp-site/ui`](../../../examples/mvp-site/ui/package.json)
— a plain root `npm install` does not do either of those; `setup` does all of
that and takes a while.

This is the same MCP server the agent CLI uses, exposing `summarize_site`,
`count_devices`, `list_devices`, `get_device`, `rank_devices` and `act_device`.

**Its gateway is not the agent gateway.** The MVP site serves a UI of its own on
`:3000` and carries no agent app; step 3 is a separate stack that reaches
across to the tool server on `:3101`. Nothing in the repo boots both halves
together yet.

### 3. A gateway carrying the agent app

Mount [`@tetherto/mdk-app-agent`](https://github.com/tetherto/mdk-app-agent) at `/` behind its own Gateway, against the
local model and MCP server this walkthrough already served.
[Mounting the app](../../../docs/guides/agent/gateway-deployment.md#mount-the-app) shows the complete `mdk.yaml` and
`mdk run`. This is the step that installs the app: `mdk add app github:tetherto/mdk-app-agent` fetches it from its
repository.

### 4. The UI

```bash
cd <your-app>            # or examples/mdk-ui-shell-template
npm install               # first time only; this project isn't a root workspace member
VITE_GATEWAY_URL=http://127.0.0.1:3847 VITE_AUTH_MODE=password VITE_AGENT_COPILOT=true npm run dev
```

The `npm install` above only needs to cover this project's own dependencies. The `ui/` toolkit it imports via `file:` links
(`react-devkit`, `ui-foundation`, `react-adapter`, this package) is already built by step 2's `npm run setup`, which chains
`npm --prefix ../.. run build:ui` — no separate build step here.

`<your-app>` can be [`examples/mdk-ui-shell-template`](../../../examples/mdk-ui-shell-template/README.md). Open `:3030` and the launcher is in the corner. `VITE_GATEWAY_URL` feeds the
`/agent` proxy from [Dev server](#dev-server); leave `VITE_MDK_API_URL` empty so
calls stay relative and go through it, the `/auth` proxy included.

`VITE_AUTH_MODE=password` puts a user name and password form on the shell template's `/signin`, which signs in against step 3's
Gateway at `/auth/login`. Create that user with
[`mdk user add <name> --admin`](../../../packages/cli/README.md#users-and-service-accounts): the flag binds it to the `admin`
role, and a user created without it answers `403` on the agent routes. `VITE_AUTH_BYPASS=true` does not work
here: its stub session sends the literal token `dev-auth-bypass`, and step 3's `mdk run` stack verifies every token, so the
co-pilot's first call answers `401`. An `.env` copied from
[`.env.example`](../../../examples/mdk-ui-shell-template/.env.example) carries the bypass on, so set it to `false` there.

`VITE_AGENT_COPILOT=true` mounts the launcher although plain `npm run dev` lists no apps; under `mdk run dashboard` the
stack's `mdk.yaml` does that.

### Checking it

```text
hey                  → a greeting, and no tool chip
list the devices     → a chip, then the devices, one per line
reboot <device-id>   → an approval card; nothing runs until you accept
```

A tool chip on the fleet questions is the thing to look for. If they answer
without one, MCP was not up when the session was created — reload the page to
mint a new one.

Against the MVP site with the example `config/devices.json`, the fleet is 10 miners (5 Whatsminer, 3 Antminer, 2
SealMiner), plus a powermeter and 4 pools, so "how many miners are there?" answers 10.

Without the UI:

With `$TOKEN` from [signing in at the Gateway](../../../docs/guides/gateway/apps.md#call-a-route):

```bash
SESSION=$(curl -sX POST localhost:3847/agent/sessions \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' | jq -r .sessionId)
curl -N -X POST localhost:3847/agent/sessions/$SESSION/messages \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"text":"how many miners are there?"}'
```

### Rough edges worth knowing

- **Sessions live in the gateway process.** Restart it and every stored session
  404s; the panel notices and mints a fresh one on the next message, so the
  transcript on screen outlives the conversation the model remembers.
- **One turn at a time.** A second message while one streams is a `409`, and a
  paused approval still counts as busy — which is why the composer stays
  disabled while a card is up.
- **Writes need approval**, and an unanswered card auto-rejects after
  `approvalTimeoutMs` (120s by default). The stream then resumes on its own.
- **No CORS, ever.** The stream route hijacks the reply, so the dev proxy in
  step 4 is not optional if the UI is on another port.

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
