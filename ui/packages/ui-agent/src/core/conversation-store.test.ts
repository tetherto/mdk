import { authStore, createAuthStore, setActiveAuthStore } from '@tetherto/mdk-ui-foundation/store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  ChatMessage,
  Conversation,
  ConversationStorage,
  SessionSource,
} from './conversation-store'
import { beginSessionEpoch, endSessionEpoch, passwordAuth } from '@tetherto/mdk-ui-foundation'
import { TOOL_STATUS } from './turn'
import {
  createConversationStore,
  deriveTitle,
  MAX_MESSAGES_PER_CONVERSATION,
  MAX_PERSISTED_TOOL_TEXT_CHARS,
  mergeConversations,
  MESSAGE_ROLE,
} from './conversation-store'

function memoryStorage(seed?: string): ConversationStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  if (seed !== undefined) data.set('key', seed)
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
  }
}

/** A session the test moves by hand, standing in for `authStore`. */
function fakeSession(initial: string | null = null) {
  const listeners = new Set<(token: string | null) => void>()
  let token = initial

  return {
    source: {
      getToken: () => token,
      subscribe: (listener: (next: string | null) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    } satisfies SessionSource,
    /** What `authStore.subscribe` does on any write, token changed or not. */
    announce(next: string | null) {
      token = next
      for (const listener of listeners) listener(next)
    },
  }
}

function userMessage(text: string, at = 1000): ChatMessage {
  return { id: crypto.randomUUID(), role: MESSAGE_ROLE.USER, text, at }
}

let storage: ReturnType<typeof memoryStorage>

beforeEach(() => {
  storage = memoryStorage()
})

function store() {
  return createConversationStore({ storage, storageKey: 'key', session: null })
}

describe('deriveTitle', () => {
  it('takes the first line of the first message', () => {
    expect(deriveTitle('How is the site doing?\nand also the pool')).toBe('How is the site doing?')
  })

  it('truncates a long question with an ellipsis', () => {
    expect(deriveTitle('x'.repeat(80))).toHaveLength(48)
  })

  it('falls back for an empty message', () => {
    expect(deriveTitle('   ')).toBe('New conversation')
  })
})

describe('createConversationStore', () => {
  it('creates a conversation and makes it active', () => {
    const api = store()
    const id = api.getState().create('c1', 1000)

    expect(api.getState().activeId).toBe(id)
    expect(api.getState().conversations).toHaveLength(1)
  })

  it('titles a conversation from its first operator message', () => {
    const api = store()
    api.getState().create('c1', 1000)
    api.getState().appendMessage('c1', userMessage('How many miners are there?'))

    expect(api.getState().conversations[0]?.title).toBe('How many miners are there?')
  })

  it('does not retitle on later messages', () => {
    const api = store()
    api.getState().create('c1', 1000)
    api.getState().appendMessage('c1', userMessage('first'))
    api.getState().appendMessage('c1', userMessage('second', 2000))

    expect(api.getState().conversations[0]?.title).toBe('first')
  })

  it('orders conversations newest first', () => {
    const api = store()
    api.getState().create('older', 1000)
    api.getState().create('newer', 2000)
    api.getState().appendMessage('older', userMessage('bump', 3000))

    expect(api.getState().conversations.map((conversation) => conversation.id)).toEqual([
      'older',
      'newer',
    ])
  })

  it('caps a transcript at the agent\'s own per-session ceiling', () => {
    const api = store()
    api.getState().create('c1', 1000)
    for (let index = 0; index < MAX_MESSAGES_PER_CONVERSATION + 10; index += 1) {
      api.getState().appendMessage('c1', userMessage(`m${index}`, 1000 + index))
    }

    expect(api.getState().conversations[0]?.messages).toHaveLength(MAX_MESSAGES_PER_CONVERSATION)
  })

  it('moves the active id when the active conversation is removed', () => {
    const api = store()
    api.getState().create('c1', 1000)
    api.getState().create('c2', 2000)
    api.getState().remove('c2')

    expect(api.getState().activeId).toBe('c1')
  })

  it('ignores selecting a conversation that does not exist', () => {
    const api = store()
    api.getState().create('c1', 1000)
    api.getState().select('nope')

    expect(api.getState().activeId).toBe('c1')
  })

  it('records the session id so a reload can resume the same server session', () => {
    const api = store()
    api.getState().create('c1', 1000)
    api.getState().setSessionId('c1', 'sess-1')

    expect(api.getState().conversations[0]?.sessionId).toBe('sess-1')
  })
})

describe('persistence', () => {
  it('reads a transcript back after a reload', () => {
    const first = store()
    first.getState().create('c1', 1000)
    first.getState().appendMessage('c1', userMessage('How is the site doing?'))

    const second = store()
    expect(second.getState().conversations[0]?.messages).toHaveLength(1)
    expect(second.getState().activeId).toBe('c1')
  })

  it('discards a corrupt payload rather than booting into a broken state', () => {
    const api = createConversationStore({ storage: memoryStorage('not json'), storageKey: 'key', session: null })
    expect(api.getState().conversations).toEqual([])
  })

  it('drops entries that do not look like conversations', () => {
    const seeded = memoryStorage(JSON.stringify({ conversations: [{ nope: true }], activeId: 'x' }))
    const api = createConversationStore({ storage: seeded, storageKey: 'key', session: null })

    expect(api.getState().conversations).toEqual([])
    expect(api.getState().activeId).toBeNull()
  })

  it('drops an activeId that names a conversation that is gone', () => {
    const seeded = memoryStorage(
      JSON.stringify({
        conversations: [{ id: 'c1', title: 't', sessionId: null, messages: [], createdAt: 1, updatedAt: 1 }],
        activeId: 'missing',
      }),
    )
    const api = createConversationStore({ storage: seeded, storageKey: 'key', session: null })

    expect(api.getState().activeId).toBeNull()
  })

  it('keeps working when storage is unavailable', () => {
    const api = createConversationStore({ storage: null, session: null })
    api.getState().create('c1', 1000)

    expect(api.getState().conversations).toHaveLength(1)
  })

  it('keeps the conversation going when a write fails on quota', () => {
    const failing: ConversationStorage = {
      getItem: () => null,
      setItem: vi.fn(() => {
        throw new Error('QuotaExceededError')
      }),
    }
    const api = createConversationStore({ storage: failing, storageKey: 'key', session: null })

    expect(() => api.getState().create('c1', 1000)).not.toThrow()
    expect(api.getState().conversations).toHaveLength(1)
  })
})

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    title: 't',
    sessionId: null,
    messages: [],
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  }
}

describe('mergeConversations', () => {
  it('keeps whichever copy was updated last', () => {
    const mine = [conversation({ id: 'c1', updatedAt: 2_000, title: 'mine' })]
    const theirs = [conversation({ id: 'c1', updatedAt: 3_000, title: 'theirs' })]

    expect(mergeConversations(mine, theirs)[0]?.title).toBe('theirs')
    expect(mergeConversations(theirs, mine)[0]?.title).toBe('theirs')
  })

  it('keeps conversations only one side has', () => {
    const merged = mergeConversations(
      [conversation({ id: 'a' })],
      [conversation({ id: 'b', updatedAt: 2_000 })],
    )

    expect(merged.map((entry) => entry.id)).toEqual(['b', 'a'])
  })
})

describe('two tabs', () => {
  const KEY = 'mdk-ui-agent:test:conversations'

  beforeEach(() => {
    globalThis.localStorage.clear()
  })

  function tab() {
    return createConversationStore({ storage: globalThis.localStorage, storageKey: KEY, session: null })
  }

  /** What the browser dispatches in every *other* tab after a write. */
  function announceWrite() {
    globalThis.dispatchEvent(
      new StorageEvent('storage', {
        key: KEY,
        newValue: globalThis.localStorage.getItem(KEY),
      }),
    )
  }

  it('merges the other tab\'s turns instead of overwriting them', () => {
    // Both tabs write the whole snapshot, so without a merge the one that acts last
    // replaces the other's transcript — and the gateway keeps no copy of it.
    const first = tab()
    const second = tab()

    first.getState().create('c1', 1_000)
    first.getState().appendMessage('c1', userMessage('from the first tab', 2_000))
    announceWrite()

    second.getState().create('c2', 3_000)
    announceWrite()

    expect(first.getState().conversations.map((entry) => entry.id).sort()).toEqual(['c1', 'c2'])
    expect(second.getState().conversations.find((entry) => entry.id === 'c1')?.messages)
      .toHaveLength(1)
  })

  it('leaves this tab\'s own active conversation alone', () => {
    const first = tab()
    first.getState().create('mine', 1_000)
    const second = tab()
    second.getState().create('theirs', 2_000)
    announceWrite()

    expect(first.getState().activeId).toBe('mine')
  })

  it('follows the other tab when it drops the entry', () => {
    // A sign-out in one tab removes the key; the union that protects against
    // overwrites must not hand the transcript back to the tab still open.
    const first = tab()
    const second = tab()

    first.getState().create('c1', 1_000)
    announceWrite()
    expect(second.getState().conversations).toHaveLength(1)

    first.getState().reset()
    announceWrite()

    expect(second.getState().conversations).toEqual([])
    expect(second.getState().activeId).toBeNull()
  })

  /** A removal, as the browser describes it: `newValue` is null whatever happened since. */
  function announceRemoval() {
    globalThis.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: null }))
  }

  it('clears on a removal even if another tab wrote in between', () => {
    // A signs out and removes the key; B finishes an outstanding turn and writes
    // its still-populated transcript back before handling A's event. Reading the
    // latest stored value there would see a transcript and merge.
    const first = tab()
    const second = tab()

    first.getState().create('c1', 1_000)
    announceWrite()
    first.getState().reset()
    second.getState().appendMessage('c1', userMessage('and the pool?', 2_000))
    expect(globalThis.localStorage.getItem(KEY)).not.toBeNull()

    announceRemoval()

    expect(second.getState().conversations).toEqual([])
  })

  it('does not delete a newer session\'s history when a late removal arrives', () => {
    // A background tab can resume long after the sign-out its queued event
    // describes. By then the operator may have signed in again and started a
    // conversation, and deleting the entry would take that one with it — and
    // propagate the removal back to the tab that owns it.
    const background = tab()
    background.getState().create('old', 1_000)
    announceWrite()

    globalThis.localStorage.removeItem(KEY)
    const foreground = tab()
    foreground.getState().create('new', 2_000)
    announceRemoval()

    // The stale removal still takes the resumed tab's own copy — a sign-out did
    // happen — but the entry the new session wrote is left alone. Asserted on
    // storage rather than on `foreground`, because every store in this process
    // shares one event target: a real tab never receives its own event.
    expect(background.getState().conversations).toEqual([])
    expect(globalThis.localStorage.getItem(KEY)).toContain('"new"')
  })

  it('does not take history back from a tab that has not signed out', () => {
    const session = fakeSession('token-a')
    const signedOut = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: session.source,
    })
    const other = tab()

    signedOut.getState().create('c1', 1_000)
    announceWrite()
    session.announce(null)
    expect(signedOut.getState().conversations).toEqual([])

    // The other tab, still holding its copy, writes again.
    other.getState().create('c2', 2_000)
    announceWrite()

    expect(signedOut.getState().conversations).toEqual([])
  })

  it('does not merge a second operator\'s chats into a tab still bound to the first', () => {
    // Two tabs on one browser, both Alice's. Alice signs out in tab A and Bob
    // signs in there. Tab B holds its own access token in memory, so nothing
    // tells it the operator changed: its session never fired, and the shared
    // epoch id it could read now says "bob". It must still refuse Bob's
    // transcript rather than merge his messages and tool results into view.
    beginSessionEpoch('alice')
    const alice = fakeSession('token-alice')
    const stale = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: alice.source,
    })
    stale.getState().create('alice-chat', 1_000)
    announceWrite()
    expect(stale.getState().conversations).toHaveLength(1)

    // Tab A signs out, taking the entry with it.
    globalThis.localStorage.removeItem(KEY)
    announceRemoval()
    expect(stale.getState().conversations).toEqual([])

    // Bob signs in there and starts a chat. Tab B's own session is untouched.
    endSessionEpoch()
    beginSessionEpoch('bob')
    tab().getState().create('bob-chat', 2_000)
    announceWrite()

    expect(stale.getState().conversations).toEqual([])
  })

  it('does not let a tab left on the previous login write over the current one', () => {
    // The other direction of the same crossing. Alice's tab keeps its token, so
    // it can still start a chat after Bob has signed in elsewhere. Labelling
    // that chat with the shared id would stamp it "bob", and Bob's tab would
    // merge Alice's messages as its own — and the write itself would replace
    // Bob's stored history with hers.
    beginSessionEpoch('alice')
    const alice = fakeSession('token-alice')
    const stale = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: alice.source,
    })

    endSessionEpoch()
    beginSessionEpoch('bob')
    const bob = tab()
    bob.getState().create('bob-chat', 1_000)
    announceWrite()
    const bobsEntry = globalThis.localStorage.getItem(KEY)

    // Alice carries on in her tab.
    stale.getState().create('alice-chat', 2_000)
    announceWrite()

    expect(globalThis.localStorage.getItem(KEY), "Bob's stored history is untouched").toBe(bobsEntry)
    expect(
      bob.getState().conversations.map((c) => c.id),
      "Bob's view never takes Alice's chat",
    ).toEqual(['bob-chat'])
  })

  it('still erases the transcript when the session expires, with no removeItem to call', () => {
    // `passwordAuth` drops the token before it ends the shared session id on a
    // refused refresh, so by the time this store clears itself its own login is
    // already null while the shared id still reads the old one. A storage with
    // no `removeItem` has nothing but the empty record to clear with — holding
    // that write back would leave the whole transcript on disk for the next
    // store to load.
    beginSessionEpoch('alice')
    const noRemove = memoryStorage()
    delete (noRemove as Partial<ConversationStorage>).removeItem

    const session = fakeSession('token-alice')
    const api = createConversationStore({
      storage: noRemove,
      storageKey: 'key',
      session: session.source,
    })
    api.getState().create('c1', 1_000)
    api.getState().appendMessage('c1', userMessage('what is rig-3 doing?', 1_100))
    expect(noRemove.data.get('key')).toContain('rig-3')

    // The refusal, in the order passwordAuth performs it.
    session.announce(null)
    endSessionEpoch()

    expect(noRemove.data.get('key') ?? '', 'the transcript is gone from storage').not.toContain(
      'rig-3',
    )
  })

  it('does not let a stale tab blank the current login\'s stored history', () => {
    // The destructive half of the same crossing. Alice's tab can still work in
    // memory, and deleting its last conversation leaves it empty — which must
    // not be mistaken for the clear a signed-out tab makes of its own entry.
    // Writing it would replace Bob's saved chats with an empty record, and his
    // tab would then follow that write and empty its own view.
    beginSessionEpoch('alice')
    const alice = fakeSession('token-alice')
    const stale = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: alice.source,
    })

    endSessionEpoch()
    beginSessionEpoch('bob')
    const bob = tab()
    bob.getState().create('bob-chat', 1_000)
    announceWrite()
    const bobsEntry = globalThis.localStorage.getItem(KEY)

    // Alice starts something in her tab and then deletes it again.
    stale.getState().create('alice-chat', 2_000)
    stale.getState().remove('alice-chat')
    expect(stale.getState().conversations).toEqual([])
    announceWrite()

    expect(globalThis.localStorage.getItem(KEY), "Bob's entry is untouched").toBe(bobsEntry)
    expect(bob.getState().conversations.map((c) => c.id), "Bob's view survives").toEqual([
      'bob-chat',
    ])
  })

  it('erases the transcript it loaded when a different operator signs in', () => {
    // The browser was closed and reopened, so the store starts with no token
    // and loads the previous operator's transcript. When the next one signs in,
    // the crossing moves this store's login before `reset()` runs — so the
    // entry being erased still carries the old one. With no `removeItem` to
    // call, rejecting that write leaves the chats on disk for the next store to
    // read back.
    beginSessionEpoch('alice')
    const noRemove = memoryStorage()
    delete (noRemove as Partial<ConversationStorage>).removeItem
    const alice = createConversationStore({
      storage: noRemove,
      storageKey: 'key',
      session: fakeSession('token-alice').source,
    })
    alice.getState().create('c1', 1_000)
    alice.getState().appendMessage('c1', userMessage('how is rig-7 doing?', 1_100))
    alice.destroy()
    expect(noRemove.data.get('key')).toContain('rig-7')

    // A new page load with nobody signed in, which reads Alice's entry back.
    endSessionEpoch()
    const reopened = fakeSession(null)
    const api = createConversationStore({
      storage: noRemove,
      storageKey: 'key',
      session: reopened.source,
    })
    expect(api.getState().conversations).toHaveLength(1)

    // Bob signs in on that page.
    beginSessionEpoch('bob')
    reopened.announce('token-bob')

    expect(api.getState().conversations, "Bob does not see Alice's chats").toEqual([])
    expect(noRemove.data.get('key') ?? '', 'and they are gone from storage').not.toContain('rig-7')
  })

  it('ignores a write to another key', () => {
    const api = tab()
    api.getState().create('c1', 1_000)

    globalThis.dispatchEvent(new StorageEvent('storage', { key: 'something-else' }))

    expect(api.getState().conversations).toHaveLength(1)
  })
})

/**
 * A transcript holds fleet data — device and container names, pool identifiers,
 * the head of every tool result — in `localStorage`, which outlives the tab and
 * is shared by everyone who uses the browser. These pin down exactly when it is
 * allowed to survive.
 */
describe('whose transcript it is', () => {
  afterEach(() => {
    endSessionEpoch()
  })

  function seeded(session: SessionSource, storage = memoryStorage()) {
    const api = createConversationStore({ storage, storageKey: 'key', session })
    api.getState().create('c1', 1_000)
    api.getState().appendMessage('c1', userMessage('how is miner-a doing?', 1_000))
    return { api, storage }
  }

  it('drops the transcript when the operator signs out', () => {
    const session = fakeSession('token-a')
    const { api } = seeded(session.source)

    session.announce(null)

    expect(api.getState().conversations).toEqual([])
    expect(api.getState().activeId).toBeNull()
  })

  it('drops it when the next operator signs in', () => {
    // The tab was never open for the sign-out — the browser was closed, or the
    // token expired while it was — so the first thing seen is a new session.
    const session = fakeSession(null)
    const { api } = seeded(session.source)

    // A person signing in, which is what mints a new login id. A token simply
    // appearing is not enough: that is also what a reload looks like.
    beginSessionEpoch()
    session.announce('token-b')

    expect(api.getState().conversations).toEqual([])
  })

  it('clears for a session source that mints no login id', () => {
    // `bearerTokenAuth()` mints none, and a host may supply a hand-rolled
    // `SessionSource` that does not either. Two absent ids are not a match —
    // treating them as one would hand the next operator these transcripts.
    const session = fakeSession(null)
    const { api } = seeded(session.source)

    session.announce('token-b')

    expect(api.getState().conversations, 'no signal means clear').toEqual([])
  })

  it('keeps it across a reload, where the cookie restores the same login', () => {
    // The access token is not persisted, so every reload starts at `null` and
    // `restore()` makes one appear. Reading that as a new operator deleted the
    // transcripts the panel had just loaded.
    beginSessionEpoch()
    const first = fakeSession('token-a')
    const { storage } = seeded(first.source)
    expect(JSON.parse(storage.data.get('key') ?? '{}').conversations).toHaveLength(1)

    // The reload: a new store over the same storage, no token yet.
    const reloaded = fakeSession(null)
    const api = createConversationStore({
      storage,
      storageKey: 'key',
      session: reloaded.source,
    })
    expect(api.getState().conversations).toHaveLength(1)

    reloaded.announce('a-fresh-token-for-the-same-login')

    expect(api.getState().conversations, 'a reload is not a change of operator').toHaveLength(1)
  })

  it('takes the stored entry away, not just its contents', () => {
    const session = fakeSession('token-a')
    const { storage } = seeded(session.source)

    session.announce(null)

    expect(storage.data.has('key')).toBe(false)
  })

  it('still empties an unpersisted store, which one tab\'s next user also reads', () => {
    const session = fakeSession('token-a')
    const api = createConversationStore({ storage: null, session: session.source })
    api.getState().create('c1', 1_000)

    session.announce(null)

    expect(api.getState().conversations).toEqual([])
  })

  it('keeps it when the token only rotates', () => {
    // A silent refresh replaces the access token every few minutes. Treating
    // that as a new operator would wipe the history under a working session.
    const session = fakeSession('token-a')
    const { api } = seeded(session.source)

    session.announce('token-a-renewed')

    expect(api.getState().conversations).toHaveLength(1)
  })

  it('keeps it across a reload of a signed-in session', () => {
    // Nothing changes on a reload: the token rehydrates before the store is
    // created, so there is no crossing to react to.
    const session = fakeSession('token-a')
    const { storage } = seeded(session.source)
    const reloaded = createConversationStore({
      storage,
      storageKey: 'key',
      session: fakeSession('token-a').source,
    })

    expect(reloaded.getState().conversations).toHaveLength(1)
  })

  it('keeps it where there is no session to begin with', () => {
    // A gateway running without an auth plugin: the token is null forever, and
    // the store sees writes to the auth state that never move it.
    const session = fakeSession(null)
    const { api } = seeded(session.source)

    session.announce(null)

    expect(api.getState().conversations).toHaveLength(1)
  })

  it('writes nothing back after a sign-out', () => {
    const session = fakeSession('token-a')
    const { storage } = seeded(session.source)

    session.announce(null)
    session.announce(null)

    expect(storage.data.has('key')).toBe(false)
  })

  it('lets go of the session when the store is destroyed', () => {
    // A store built per page mount stays reachable from the shared session
    // otherwise, holding its transcript and reacting to later sign-outs.
    const session = fakeSession('token-a')
    const api = createConversationStore({ storage: null, session: session.source })
    api.getState().create('c1', 1_000)

    api.destroy()
    session.announce(null)

    expect(api.getState().conversations).toHaveLength(1)
  })
})

describe('what is written', () => {
  it('caps a tool result in storage but not in memory', () => {
    // `list_devices` on a real fleet is the whole fleet serialized, and it would be
    // rewritten on every later change.
    const long = 'x'.repeat(MAX_PERSISTED_TOOL_TEXT_CHARS + 500)
    const api = store()
    api.getState().create('c1', 1_000)
    api.getState().appendMessage('c1', {
      id: 'm1',
      role: MESSAGE_ROLE.ASSISTANT,
      text: 'done',
      at: 1_000,
      tools: [{ id: 't:0', name: 'list_devices', args: {}, status: TOOL_STATUS.OK, startedAt: 0, text: long }],
    })

    expect(api.getState().conversations[0]?.messages[0]?.tools?.[0]?.text).toHaveLength(long.length)
    expect(storage.data.get('key')!.length).toBeLessThan(long.length)
  })

  it('does not write again when nothing changed', () => {
    const writes = vi.fn()
    const counting: ConversationStorage = {
      getItem: () => null,
      setItem: writes,
    }
    const api = createConversationStore({ storage: counting, storageKey: 'key', session: null })

    api.getState().create('c1', 1_000)
    api.getState().select('c1')
    api.getState().select('c1')

    expect(writes).toHaveBeenCalledTimes(1)
  })
})

/**
 * Transcripts are cleared when the operator changes, and the operator's
 * session is wherever the app's provider keeps it — not necessarily the
 * `authStore` singleton. `passwordAuth()` keeps its own, so a store watching
 * the singleton would never see a sign-out, and one operator's chats would
 * still be on screen for the next.
 */
describe('whose session the default store follows', () => {
  afterEach(() => {
    setActiveAuthStore(authStore)
    authStore.getState().reset()
  })

  it('clears on a sign-out in the store the provider actually uses', () => {
    const session = createAuthStore()
    session.getState().setToken('operator-one')
    setActiveAuthStore(session)

    const store = createConversationStore({ storage: memoryStorage() })
    store.getState().create('c1', 1000)
    store.getState().appendMessage('c1', userMessage('the first operator'))
    expect(store.getState().conversations).toHaveLength(1)

    session.getState().setToken(null)

    expect(store.getState().conversations, 'the next operator must not see these').toHaveLength(0)
    store.destroy()
  })

  it('still clears when this module was imported before the provider existed', () => {
    // The ordering a host controls only by accident: `ui-agent` is imported,
    // building this store against whatever session is active — the singleton —
    // and the app calls `passwordAuth()` afterwards. The claim that follows
    // has to reach this subscription, or a sign-out is never seen and the next
    // operator inherits the transcripts.
    const store = createConversationStore({ storage: memoryStorage(), storageKey: 'key' })

    // The app's provider, built afterwards. It keeps its session in a store of
    // its own and claims it — and that claim is the only thing that can tell
    // this subscription to follow.
    const provider = passwordAuth({ fetchImpl: (async () => new Response('{}')) as unknown as typeof fetch })
    const session = provider.store!
    beginSessionEpoch()
    session.getState().setToken('operator-one')

    store.getState().create('c1', 1_000)
    store.getState().appendMessage('c1', userMessage('the first operator', 1_000))
    expect(store.getState().conversations).toHaveLength(1)

    session.getState().setToken(null)

    expect(store.getState().conversations, 'the sign-out must reach it').toHaveLength(0)
    store.destroy()
  })

  it('re-attaches when the provider is built after the store', () => {
    // The ordering that actually happens: this module is imported, and its
    // singleton binds to whatever is active, before the app runs
    // `passwordAuth()`.
    const store = createConversationStore({ storage: memoryStorage() })

    const session = createAuthStore()
    session.getState().setToken('operator-one')
    setActiveAuthStore(session)

    store.getState().create('c1', 1000)
    store.getState().appendMessage('c1', userMessage('after the swap'))
    expect(store.getState().conversations).toHaveLength(1)

    session.getState().setToken(null)

    expect(store.getState().conversations).toHaveLength(0)
    store.destroy()
  })
})
