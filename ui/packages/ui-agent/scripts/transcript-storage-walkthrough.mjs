#!/usr/bin/env node
/**
 * What the agent panel leaves in `localStorage`, as two operators share a
 * browser. Run it on this branch and on the one you are comparing against:
 *
 *   npm run build --workspace @tetherto/mdk-ui-foundation
 *   npm run build --workspace @tetherto/mdk-ui-agent
 *   node packages/ui-agent/scripts/transcript-storage-walkthrough.mjs
 *
 * It drives the real `createConversationStore` and the real session-epoch
 * helpers over one in-memory storage, so every line below is the store's own
 * behaviour rather than a description of it.
 *
 * Tabs are modelled properly, because half of what this shows is cross-tab: each
 * one gets its own storage façade over the shared data, and a write or a removal
 * is delivered as a `storage` event to every *other* tab, never to the one that
 * made it — which is what a browser does. Without that a tab left on an ended
 * session never hears the removal that retires it, and step 5 below prints
 * something no browser would.
 *
 * The one thing it cannot model: `subscribeToSessionEpoch` is per-tab in a
 * browser and per-process here, so every store hears every mint. It makes no
 * difference to these steps — a tab's id only matters when its own token moves,
 * and no tab's token moves while another is signing in — but it is why the
 * assertions live in `src/core/conversation-store.test.ts` and not here. This
 * prints; it does not prove.
 */

const data = new Map()

/** Tabs, in the order they were opened, with the `storage` listeners each wired. */
const tabs = []
let wiredByCurrentTab = []

globalThis.addEventListener = (type, listener) => {
  if (type === 'storage') wiredByCurrentTab.push(listener)
}
globalThis.removeEventListener = () => {}

/** What the browser dispatches in every tab but the one that wrote. */
function broadcast(from, key, newValue) {
  for (const tab of tabs) {
    if (tab.storage === from) continue
    for (const listener of tab.listeners) listener({ key, newValue })
  }
}

function tabStorage() {
  const self = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
      broadcast(self, key, value)
    },
    removeItem: (key) => {
      data.delete(key)
      broadcast(self, key, null)
    },
    get length() {
      return data.size
    },
    key: (index) => [...data.keys()][index] ?? null,
  }
  return self
}

globalThis.localStorage = tabStorage()

const { beginSessionEpoch, endSessionEpoch } = await import('@tetherto/mdk-ui-foundation')
const { createConversationStore } = await import('@tetherto/mdk-ui-agent/core')

const KEY = 'mdk-ui-agent:conversations:v1'

/**
 * Open a tab: its own storage, its own `storage` listener.
 *
 * The store only wires one for what is `globalThis.localStorage` at the moment
 * it is built, so that is pointed at this tab's façade first — the same thing a
 * browser does by giving each tab its own `localStorage` over shared data.
 */
function openTab(session) {
  const storage = tabStorage()
  globalThis.localStorage = storage
  wiredByCurrentTab = []
  const store = createConversationStore({ storage, session })
  tabs.push({ storage, listeners: [...wiredByCurrentTab] })
  return store
}

/** A session the script moves by hand, standing in for the app's auth provider. */
function session(initial = null) {
  const listeners = new Set()
  let token = initial
  return {
    source: {
      getToken: () => token,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    set(next) {
      token = next
      for (const listener of listeners) listener(next)
    },
  }
}

function chat(store, id, text) {
  store.getState().create(id, Date.now())
  store.getState().appendMessage(id, {
    id: `m-${id}`,
    role: 'user',
    text,
    at: Date.now(),
  })
}

function show(step) {
  const keys = [...data.keys()].filter((key) => key.startsWith(KEY))
  console.log(`\n${step}`)
  if (keys.length === 0) console.log('  (no conversations key)')
  for (const key of keys) {
    const titles = JSON.parse(data.get(key)).conversations.map((entry) => entry.title)
    console.log(`  ${key}\n    ${titles.length > 0 ? titles.join(', ') : '(empty)'}`)
  }
}

function sees(label, store) {
  const titles = store.getState().conversations.map((entry) => entry.title)
  console.log(`  ${label} shows: ${titles.length > 0 ? titles.join(', ') : '(nothing)'}`)
}

/* An entry written before any of this, which is what an upgrade finds. */
data.set(
  KEY,
  JSON.stringify({
    conversations: [
      { id: 'old', title: 'from a release before this', sessionId: null, messages: [], createdAt: 1, updatedAt: 1 },
    ],
    activeId: 'old',
  }),
)
show('0. before anyone signs in — an entry left by an earlier release')

/* --- Alice signs in, in the tab she has open. --------------------------- */
const alice = session(null)
const aliceTab = openTab(alice.source)
beginSessionEpoch()
alice.set('alice-token')
chat(aliceTab, 'a1', 'how is rig-7 doing?')

/* A second tab of Alice's. It keeps its own token in memory and is never told
 * about anything that happens below — which is what a background tab is. */
const leftOpen = session('alice-token')
const staleTab = openTab(leftOpen.source)
show('1. Alice signs in and asks about a rig')
sees('Alice', aliceTab)

/* --- A reload: a new store over the same storage, the token restored. ---- */
const reloaded = session(null)
const afterReload = openTab(reloaded.source)
reloaded.set('a-fresh-token-for-the-same-login')
show('2. Alice reloads the page')
sees('Alice', afterReload)

/* --- Alice signs out. ---------------------------------------------------- */
endSessionEpoch()
reloaded.set(null)
alice.set(null)
show('3. Alice signs out')
sees('Alice', afterReload)

/* --- Bob sits down at the same browser. ---------------------------------- */
const bob = session(null)
const bobTab = openTab(bob.source)
beginSessionEpoch()
bob.set('bob-token')
chat(bobTab, 'b1', 'what is the site drawing?')
show('4. Bob signs in and asks his own question')
sees('Bob', bobTab)
sees("Alice's old tab", afterReload)

/* --- The tab left open on Alice's session carries on with its own token. - */
chat(staleTab, 'a2', 'and the pool?')
show("5. the tab still on Alice's session asks something else")
sees('Bob', bobTab)
sees("Alice's left-open tab", staleTab)
