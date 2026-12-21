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

function memoryStorage(
  seed?: string,
  seedKey = 'key',
): ConversationStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  if (seed !== undefined) data.set(seedKey, seed)
  return {
    data,
    // Enumerable, like `localStorage`, so the sign-in sweep has something to walk.
    get length() {
      return data.size
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
  }
}

/** Where a login's transcripts live, for a store built with `storageKey: base`. */
function address(epoch: string | null, base = 'key') {
  return epoch === null ? base : `${base}:${epoch}`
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
  // The login id lives in `localStorage` and so outlives a test that mints one.
  endSessionEpoch()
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

  it('keeps the conversation going when the storage throws on enumeration', () => {
    // The sweep is the one place that walks the whole storage, and a storage can
    // refuse that in a privacy mode. Every other access here is wrapped; an
    // error escaping this one would take the store's construction with it, and
    // then a sign-in.
    const hostile: ConversationStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      get length(): number {
        throw new Error('SecurityError')
      },
      key: () => {
        throw new Error('SecurityError')
      },
    }
    const session = fakeSession(null)

    const api = createConversationStore({ storage: hostile, storageKey: 'key', session: session.source })
    expect(() => api.getState().create('c1', 1000)).not.toThrow()

    beginSessionEpoch()
    expect(() => session.announce('token-a')).not.toThrow()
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
  /** The login both tabs are inside, and so the address they share. */
  let epoch: string

  beforeEach(() => {
    globalThis.localStorage.clear()
    epoch = beginSessionEpoch()
  })

  afterEach(() => {
    globalThis.localStorage.clear()
  })

  function tab() {
    return createConversationStore({ storage: globalThis.localStorage, storageKey: KEY, session: null })
  }

  /** What the browser dispatches in every *other* tab after a write. */
  function announceWrite(key = address(epoch, KEY)) {
    globalThis.dispatchEvent(
      new StorageEvent('storage', {
        key,
        newValue: globalThis.localStorage.getItem(key),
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
  function announceRemoval(key = address(epoch, KEY)) {
    globalThis.dispatchEvent(new StorageEvent('storage', { key, newValue: null }))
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
    expect(globalThis.localStorage.getItem(address(epoch, KEY))).not.toBeNull()

    announceRemoval()

    expect(second.getState().conversations).toEqual([])
  })

  it('writes nothing more once the entry it owns has been taken away', () => {
    // The removal is a sign-out, and a sign-out is browser-wide, so this tab is
    // past the end of its session however live the token it holds in memory
    // looks. Carrying on would put the transcript back under a login that has
    // ended, where the next sweep is the only thing that would take it away.
    const api = tab()
    api.getState().create('c1', 1_000)
    globalThis.localStorage.removeItem(address(epoch, KEY))

    announceRemoval()
    api.getState().create('c2', 2_000)

    expect(api.getState().conversations.map((entry) => entry.id)).toEqual(['c2'])
    expect(globalThis.localStorage.getItem(address(epoch, KEY))).toBeNull()
  })

  it('does not delete a newer session\'s history when a late removal arrives', () => {
    // A background tab can resume long after the sign-out its queued event
    // describes. By then the next operator may have signed in and started a
    // conversation, and deleting the entry would take that one with it.
    const background = tab()
    background.getState().create('old', 1_000)
    announceWrite()

    // The sign-out, and the next operator signing in.
    globalThis.localStorage.removeItem(address(epoch, KEY))
    endSessionEpoch()
    const next = beginSessionEpoch()
    const foreground = tab()
    foreground.getState().create('new', 2_000)

    announceRemoval(address(epoch, KEY))

    // The stale removal still takes the resumed tab's own copy — a sign-out did
    // happen — and the new login's tab does not even hear it: the event names an
    // address it does not have. In this process every store shares one event
    // target, where a real tab never receives its own event, so that is the
    // stronger of the two assertions.
    expect(background.getState().conversations).toEqual([])
    expect(foreground.getState().conversations.map((entry) => entry.id)).toEqual(['new'])
    expect(globalThis.localStorage.getItem(address(next, KEY))).toContain('"new"')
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

  /**
   * Alice's tab, left open on the login that was current when it was built, and
   * Bob's, built after Bob signed in. Alice keeps her own access token in
   * memory, so nothing tells her tab the operator changed — her session never
   * fires. The pair below is the crossing every one of the five review findings
   * on this file was an instance of.
   */
  function aliceLeftOpen() {
    const alice = fakeSession('token-alice')
    const stale = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: alice.source,
    })
    return { alice, stale, aliceEpoch: epoch }
  }

  /** …and Bob signing in elsewhere, which Alice's tab is never told about. */
  function bobSignsIn() {
    endSessionEpoch()
    const bobEpoch = beginSessionEpoch()
    return { bob: tab(), bobEpoch }
  }

  it('never sees a second operator\'s chats in a tab still bound to the first', () => {
    // Bob's transcript is at an address Alice's tab does not have and never asks
    // for, so there is no write for it to accept and nothing to validate.
    const { stale, aliceEpoch } = aliceLeftOpen()
    stale.getState().create('alice-chat', 1_000)
    expect(globalThis.localStorage.getItem(address(aliceEpoch, KEY))).toContain('alice-chat')

    const { bob, bobEpoch } = bobSignsIn()
    bob.getState().create('bob-chat', 2_000)
    announceWrite(address(bobEpoch, KEY))

    expect(stale.getState().conversations.map((entry) => entry.id)).toEqual(['alice-chat'])
    expect(globalThis.localStorage.getItem(address(bobEpoch, KEY))).toContain('bob-chat')
    expect(
      globalThis.localStorage.getItem(address(aliceEpoch, KEY)),
      "Alice's entry was swept when Bob's tab took its address",
    ).toBeNull()
  })

  it('cannot write over the current login, because it writes somewhere else', () => {
    // Alice can still start a chat in her tab. Labelling it used to be the whole
    // problem: stamped with the shared id it read as Bob's, and the write itself
    // replaced his stored history with hers.
    const { stale, aliceEpoch } = aliceLeftOpen()
    const { bob, bobEpoch } = bobSignsIn()
    bob.getState().create('bob-chat', 1_000)
    const bobsEntry = globalThis.localStorage.getItem(address(bobEpoch, KEY))
    expect(bobsEntry, 'Bob has an entry of his own to be overwritten').toContain('bob-chat')

    stale.getState().create('alice-chat', 2_000)
    announceWrite(address(aliceEpoch, KEY))

    expect(
      globalThis.localStorage.getItem(address(bobEpoch, KEY)),
      "Bob's stored history is untouched",
    ).toBe(bobsEntry)
    expect(
      bob.getState().conversations.map((entry) => entry.id),
      "Bob's view never takes Alice's chat",
    ).toEqual(['bob-chat'])
  })

  it('cannot blank the current login\'s stored history either', () => {
    // The destructive half of the same crossing, and the one an empty record
    // used to slip through: deleting her last conversation leaves Alice's tab
    // empty, which read as the clear a signed-out tab makes of its own entry.
    const { stale, aliceEpoch } = aliceLeftOpen()
    const { bob, bobEpoch } = bobSignsIn()
    bob.getState().create('bob-chat', 1_000)
    const bobsEntry = globalThis.localStorage.getItem(address(bobEpoch, KEY))
    expect(bobsEntry, 'Bob has an entry of his own to be blanked').toContain('bob-chat')

    stale.getState().create('alice-chat', 2_000)
    stale.getState().remove('alice-chat')
    expect(stale.getState().conversations).toEqual([])
    announceWrite(address(aliceEpoch, KEY))

    expect(
      globalThis.localStorage.getItem(address(bobEpoch, KEY)),
      "Bob's entry is untouched",
    ).toBe(bobsEntry)
    expect(bob.getState().conversations.map((entry) => entry.id), "Bob's view survives").toEqual([
      'bob-chat',
    ])
  })

  it('does not delete the current login\'s entry when a stale tab signs out', () => {
    // `reset()` removes an entry outright. Alice's tab signing out — or having a
    // refresh refused — takes its own view away and nothing else.
    const { alice, stale } = aliceLeftOpen()
    const { bob, bobEpoch } = bobSignsIn()
    bob.getState().create('bob-chat', 1_000)
    const bobsEntry = globalThis.localStorage.getItem(address(bobEpoch, KEY))
    expect(bobsEntry, 'Bob has an entry of his own to be deleted').toContain('bob-chat')

    alice.announce(null)

    expect(stale.getState().conversations, 'Alice\'s own view is cleared').toEqual([])
    expect(
      globalThis.localStorage.getItem(address(bobEpoch, KEY)),
      "Bob's entry survives",
    ).toBe(bobsEntry)
  })

  it('still erases the transcript when the session expires, with no removeItem to call', () => {
    // `passwordAuth` drops the token before it ends the shared session id on a
    // refused refresh, so by the time this store clears itself the shared id
    // still reads the login it is leaving. A storage with no `removeItem` has
    // nothing but the empty record to clear with — holding that write back, as
    // an ownership test once did, leaves the whole transcript on disk.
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
    expect(noRemove.data.get(address(epoch))).toContain('rig-3')

    // The refusal, in the order passwordAuth performs it.
    session.announce(null)
    endSessionEpoch()

    expect(
      noRemove.data.get(address(epoch)) ?? '',
      'the transcript is gone from storage',
    ).not.toContain('rig-3')
  })

  it('does not read a previous operator\'s transcript back on a page with nobody signed in', () => {
    // The browser was closed and reopened. This store used to load whatever sat
    // at the single key and show it until a sign-in cleared it — which left the
    // erasing to a guard, and the guard refused it. A page with no login now
    // addresses no login: there is nothing to show, and nothing to erase.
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
    expect(noRemove.data.get(address(epoch))).toContain('rig-7')

    // A new page load with nobody signed in.
    endSessionEpoch()
    const reopened = fakeSession(null)
    const api = createConversationStore({
      storage: noRemove,
      storageKey: 'key',
      session: reopened.source,
    })

    expect(api.getState().conversations, 'nothing is read back').toEqual([])

    // Bob signs in on that page and starts a chat of his own.
    const bobEpoch = beginSessionEpoch()
    reopened.announce('token-bob')
    api.getState().create('bob-chat', 2_000)

    expect(noRemove.data.get(address(bobEpoch)), "Bob's chat is at his own address").toContain(
      'bob-chat',
    )
    // The limit of a storage with no `removeItem`: the sweep has no way to take
    // Alice's entry off the disk, so it stays there — at an address no later
    // login can name, since every sign-in mints a fresh id. `localStorage`, the
    // storage this actually runs on, has `removeItem` and is swept; the test
    // below asserts that.
    expect([...noRemove.data.keys()].sort()).toEqual([address(bobEpoch), address(epoch)].sort())
  })

  it('does not follow a login another tab began', () => {
    // The login id lives in `localStorage`, so a second operator signing in
    // elsewhere moves it under this tab — which is what writing it directly
    // stands for here, since a store only hears the mints made in its own tab.
    //
    // This tab is mid-restore for Alice: her token arrives afterwards. Reading
    // the shared id at that moment answers "which login did this browser last
    // begin", not "whose token is this", and the tab would address, read and
    // write Bob's entry while holding Alice's session.
    const aliceEpoch = beginSessionEpoch()
    const restoring = fakeSession(null)
    const alice = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: restoring.source,
    })

    const bobEpoch = 'a-login-this-tab-never-saw-begin'
    globalThis.localStorage.setItem('mdk:auth:epoch', bobEpoch)
    globalThis.localStorage.setItem(
      address(bobEpoch, KEY),
      JSON.stringify({ conversations: [conversation({ id: 'bob-chat' })], activeId: 'bob-chat' }),
    )

    restoring.announce('a-token-for-the-session-alice-already-had')

    expect(alice.getState().conversations, "Bob's chats are never shown").toEqual([])
    alice.getState().create('alice-chat', 2_000)

    expect(
      globalThis.localStorage.getItem(address(bobEpoch, KEY)),
      "Bob's entry is neither written nor swept",
    ).toContain('bob-chat')
    expect(
      globalThis.localStorage.getItem(address(aliceEpoch, KEY)),
      'and Alice keeps her own address',
    ).toContain('alice-chat')
  })

  it('does not reclaim an address a removal retired', () => {
    // Alice's tab is restoring. Bob signs in elsewhere, which sweeps her entry
    // away, and her tab gives the address up on the removal. When the delayed
    // restore finally lands, rebuilding that address would sweep the disk on a
    // dead login's authority: Bob's chats deleted, and his tab retiring in turn
    // when it saw its own entry go.
    const restoring = fakeSession(null)
    const alice = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: restoring.source,
    })
    alice.getState().create('alice-chat', 1_000)
    expect(globalThis.localStorage.getItem(address(epoch, KEY))).toContain('alice-chat')

    // Bob's tab signs in and sweeps, which this tab hears only as a removal.
    const bobEpoch = 'a-login-this-tab-never-saw-begin'
    globalThis.localStorage.setItem('mdk:auth:epoch', bobEpoch)
    globalThis.localStorage.removeItem(address(epoch, KEY))
    globalThis.localStorage.setItem(
      address(bobEpoch, KEY),
      JSON.stringify({ conversations: [conversation({ id: 'bob-chat' })], activeId: 'bob-chat' }),
    )
    announceRemoval(address(epoch, KEY))

    restoring.announce('alices-restore-landing-late')

    expect(
      globalThis.localStorage.getItem(address(bobEpoch, KEY)),
      "Bob's chats survive the late restore",
    ).toContain('bob-chat')
    expect(alice.getState().conversations, 'and the retired tab shows nothing').toEqual([])
  })

  it('does not sweep a live login away when it cannot name its own', () => {
    // The same restore as above, from a tab that was built before anyone signed
    // in, so it has no id at all. Not knowing which login this is, is not
    // grounds to delete the one that is signed in elsewhere — the sweep is
    // justified by knowing the browser's current login, and here it does not.
    endSessionEpoch()
    const restoring = fakeSession(null)
    const unknown = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: restoring.source,
    })

    const elsewhere = 'a-login-this-tab-never-saw-begin'
    globalThis.localStorage.setItem('mdk:auth:epoch', elsewhere)
    globalThis.localStorage.setItem(
      address(elsewhere, KEY),
      JSON.stringify({ conversations: [conversation({ id: 'theirs' })], activeId: 'theirs' }),
    )

    restoring.announce('a-token-from-a-session-this-tab-did-not-begin')

    expect(unknown.getState().conversations, 'nothing is read back').toEqual([])
    expect(
      globalThis.localStorage.getItem(address(elsewhere, KEY)),
      'and the login that is signed in keeps its chats',
    ).toContain('theirs')
  })

  it('takes an address without erasing what is already at it', () => {
    // Taking an address is a read, never a wipe. A tab that cleared on arrival
    // would delete a transcript already saved there — and the tab that saved it,
    // watching its own entry go, would give its address up and stop saving while
    // still signed in.
    endSessionEpoch()
    const waiting = fakeSession(null)
    const a = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: waiting.source,
    })

    const signedIn = beginSessionEpoch()
    const b = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: fakeSession('token-b').source,
    })
    b.getState().create('b-chat', 1_000)
    const bEntry = globalThis.localStorage.getItem(address(signedIn, KEY))
    expect(bEntry).toContain('b-chat')

    waiting.announce('a-token-for-the-session-already-under-way')

    expect(
      globalThis.localStorage.getItem(address(signedIn, KEY)),
      "B's transcript survives",
    ).toBe(bEntry)
    expect(
      a.getState().conversations.map((entry) => entry.id),
      'and the tab that joined shows it, being the same operator',
    ).toEqual(['b-chat'])

    b.getState().create('b-second', 2_000)
    expect(
      globalThis.localStorage.getItem(address(signedIn, KEY)),
      'B is still saving',
    ).toContain('b-second')
  })

  it('ignores a write to another key', () => {
    const api = tab()
    api.getState().create('c1', 1_000)

    globalThis.dispatchEvent(new StorageEvent('storage', { key: 'something-else' }))

    expect(api.getState().conversations).toHaveLength(1)
  })
})

/**
 * One login, one entry. The key carries the login, so without this the browser
 * would accumulate a transcript per sign-in — each one fleet data nobody can
 * read any more, sitting in `localStorage` until someone clears the site.
 */
describe('one key per login', () => {
  const KEY = 'mdk-ui-agent:test:conversations'

  beforeEach(() => {
    globalThis.localStorage.clear()
  })

  afterEach(() => {
    globalThis.localStorage.clear()
  })

  function keysUnder(base: string) {
    const names: string[] = []
    for (let index = 0; index < globalThis.localStorage.length; index += 1) {
      const name = globalThis.localStorage.key(index)
      if (name !== null && (name === base || name.startsWith(`${base}:`))) names.push(name)
    }
    return names
  }

  it('leaves exactly one conversations key behind when an operator signs in', () => {
    const session = fakeSession(null)
    const api = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: session.source,
    })

    for (const chat of ['first', 'second', 'third']) {
      const signedIn = beginSessionEpoch()
      session.announce(`token-${chat}`)
      api.getState().create(chat, 1_000)
      expect(keysUnder(KEY), `after signing in as ${chat}`).toEqual([address(signedIn, KEY)])

      endSessionEpoch()
      session.announce(null)
    }
  })

  it('drops the entry written before the key carried a login', () => {
    // Anything at the unsuffixed key predates this. There is no way to tell
    // whose it was, and guessing is the disclosure the addressing removes — so
    // it goes, which is the file's standing position that losing local history
    // beats showing the wrong history.
    globalThis.localStorage.setItem(
      KEY,
      JSON.stringify({ conversations: [conversation({ id: 'legacy' })], activeId: 'legacy' }),
    )

    const signedIn = beginSessionEpoch()
    const api = createConversationStore({
      storage: globalThis.localStorage,
      storageKey: KEY,
      session: null,
    })

    expect(api.getState().conversations, 'it is not adopted').toEqual([])
    expect(keysUnder(KEY), 'and it is not left on disk').toEqual([])

    api.getState().create('c1', 1_000)
    expect(keysUnder(KEY)).toEqual([address(signedIn, KEY)])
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
    const signedIn = beginSessionEpoch()
    const first = fakeSession('token-a')
    const { storage } = seeded(first.source)
    expect(JSON.parse(storage.data.get(address(signedIn)) ?? '{}').conversations).toHaveLength(1)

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
