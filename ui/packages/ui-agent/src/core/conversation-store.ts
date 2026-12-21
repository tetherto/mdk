/**
 * Conversation history, persisted client-side.
 *
 * The gateway keeps sessions in an in-memory `Map` per process — no titles, no
 * timestamps, no transcripts, and nothing survives a restart — and exposes no
 * route to list them. So the Conversations view is backed from here instead.
 *
 * A stored `sessionId` is therefore a weak reference: it 404s after a gateway
 * restart or once the agent's own 30-minute session TTL lapses. That is expected,
 * not an error — the transcript still reads back, and the next message mints a
 * fresh session (see `useAgentChat`).
 *
 * What is stored is fleet data: device and container names, pool identifiers and
 * the head of every tool result. It therefore belongs to one operator's session
 * and no further — see {@link SessionSource} for how it is discarded.
 *
 * That boundary is drawn by the storage key, not by anything stored inside the
 * value: each login's transcripts live at an address only that login can name
 * (see {@link storageKeyFor}). A tab reads and writes one key, so there is no
 * entry two operators can both reach and nothing to validate a claim against —
 * and signing in sweeps the rest away, which is where the disk is cleaned up.
 */

import { currentSessionEpoch, subscribeToSessionEpoch } from '@tetherto/mdk-ui-foundation'
import { getActiveAuthStore, subscribeToActiveAuthStore } from '@tetherto/mdk-ui-foundation/store'
import { createStore } from 'zustand/vanilla'
import type { StoreApi } from 'zustand/vanilla'

import type { ToolStep } from './turn'
import { uuid } from './uuid'

/**
 * The prefix every conversations entry is stored under. The login that owns the
 * transcripts goes on the end — see {@link storageKeyFor}.
 */
export const CONVERSATION_STORAGE_KEY = 'mdk-ui-agent:conversations:v1'

/** Keeps localStorage bounded. The oldest conversations fall off the end. */
export const MAX_CONVERSATIONS = 50
/** Mirrors the agent's own per-session ceiling in `backend/core/agent/src/session-store.js`. */
export const MAX_MESSAGES_PER_CONVERSATION = 200
/**
 * How much of a tool result is kept in storage.
 *
 * A `list_devices` result is the whole fleet serialized, and it is written again on
 * every subsequent change. The full text stays in memory for the session — this is
 * only what survives a reload, where the chip's tooltip is a convenience and the
 * quota is not. Mirrors `HISTORY_RESULT_CHARS` in the producer's own transcript.
 */
export const MAX_PERSISTED_TOOL_TEXT_CHARS = 400

export const MESSAGE_ROLE = {
  USER: 'user',
  ASSISTANT: 'assistant',
  /** Not from the model: something the panel itself has to tell the operator. */
  SYSTEM: 'system',
} as const

export type MessageRole = (typeof MESSAGE_ROLE)[keyof typeof MESSAGE_ROLE]

export type ChatMessage = {
  id: string
  role: MessageRole
  text: string
  at: number
  /** Assistant only: the tool chips for this turn, in call order. */
  tools?: ToolStep[]
  /** Assistant only: set when the turn ended on an `error` event. Raw `ERR_*` codes included. */
  error?: string | null
  /**
   * Assistant only: the turn was stopped before it finished — by the operator, or
   * by the panel unmounting. Whatever streamed is kept, but it is not the whole
   * answer and must not read back as one.
   */
  interrupted?: boolean
}

export type Conversation = {
  id: string
  title: string
  /** Null until the first turn creates one, or after a stale one is discarded. */
  sessionId: string | null
  messages: ChatMessage[]
  createdAt: number
  updatedAt: number
}

export type ConversationState = {
  conversations: Conversation[]
  activeId: string | null
}

export type ConversationActions = {
  create: (id?: string, at?: number) => string
  select: (id: string) => void
  remove: (id: string) => void
  setSessionId: (id: string, sessionId: string | null) => void
  appendMessage: (id: string, message: ChatMessage) => void
  updateMessage: (id: string, messageId: string, patch: Partial<ChatMessage>) => void
  /**
   * Drops every conversation, in memory and in storage.
   *
   * Called automatically when the session changes (see {@link SessionSource}).
   * A host whose sign-out does not go through a token store should call it
   * there: `conversationStore.getState().reset()`.
   */
  reset: () => void
}

export type ConversationStore = ConversationState & ConversationActions

/**
 * Everything but `getItem` and `setItem` is optional so an existing custom
 * storage still satisfies the type.
 *
 * Without `removeItem`, {@link ConversationActions.reset} can only overwrite the
 * entry with an empty record rather than take it away — the content is gone
 * either way, which is the part that matters. Without `length` and `key`, the
 * entries other logins left behind cannot be enumerated and so are not swept
 * (see {@link dropOtherLogins}); `localStorage`, which is what this runs on,
 * has all four.
 */
export type ConversationStorage = Pick<Storage, 'getItem' | 'setItem'> &
  Partial<Pick<Storage, 'removeItem' | 'length' | 'key'>>

/**
 * Whatever says whether an operator is signed in, and tells us when that
 * changes.
 *
 * Structural on purpose: the default reads the `authStore` singleton, a host
 * with its own session model supplies an equivalent, and tests pass `null`.
 */
export type SessionSource = {
  /** The current session token, or `null` when there is no session. */
  getToken: () => string | null
  /** Calls `listener` on every change; returns an unsubscribe. */
  subscribe: (listener: (token: string | null) => void) => () => void
}

export type ConversationStoreOptions = {
  /** The prefix entries are stored under; the login is appended to it. */
  storageKey?: string
  /** Pass `null` to disable persistence entirely (tests, SSR). */
  storage?: ConversationStorage | null
  /**
   * The session transcripts belong to. Defaults to the `authStore` singleton;
   * pass `null` to leave history bound to nothing, which is what a store with
   * no persistence wants anyway.
   */
  session?: SessionSource | null
}

const initialState: ConversationState = { conversations: [], activeId: null }

/**
 * `localStorage` throws on access in some privacy modes and does not exist
 * outside the browser, so it is probed rather than assumed.
 */
function defaultStorage(): ConversationStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/**
 * Whichever store the app's auth provider is keeping its session in.
 *
 * Not the `authStore` singleton directly. `passwordAuth()` keeps its session
 * in a store of its own, so a transcript store watching the singleton would
 * never see a sign-in or a sign-out — and this is the subscription that clears
 * one operator's chats before the next one's. Reading the singleton silently
 * left the previous operator's messages on screen and in storage.
 *
 * Re-attaches when the active store is swapped. This module's `conversationStore`
 * is built at import, usually before the app constructs its provider, so the
 * first binding is to whatever was active then — the singleton. The swap is
 * itself a possible change of operator, so the listener is told the new store's
 * token rather than waiting for that store's next write.
 *
 * A zustand subscriber fires on any state change, so the listener is handed the
 * token read back from the store, and the caller decides whether it moved.
 */
function defaultSession(): SessionSource {
  return {
    getToken: () => getActiveAuthStore().getState().token,
    subscribe: (listener) => {
      const attach = () =>
        getActiveAuthStore().subscribe(() => listener(getActiveAuthStore().getState().token))
      let detach = attach()
      const stopWatching = subscribeToActiveAuthStore(() => {
        detach()
        detach = attach()
        listener(getActiveAuthStore().getState().token)
      })
      return () => {
        detach()
        stopWatching()
      }
    },
  }
}

/** First line of the first user message, which is what the design lists. */
export function deriveTitle(text: string, max = 48): string {
  const line = text.trim().split('\n')[0]?.trim() ?? ''
  if (line.length === 0) return 'New conversation'
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`
}

export function newConversation(id: string, at: number): Conversation {
  return { id, title: 'New conversation', sessionId: null, messages: [], createdAt: at, updatedAt: at }
}

function isConversation(value: unknown): value is Conversation {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<Conversation>
  return typeof candidate.id === 'string' && Array.isArray(candidate.messages)
}

/**
 * The address a login's transcripts live at.
 *
 * The login goes in the key rather than in a field inside the value, so a tab
 * can only ever read and write the entry belonging to the operator it is signed
 * in as. Nothing is claimed, so nothing has to be validated: one operator's
 * transcripts cannot be merged into another's view, and a tab left on a previous
 * login cannot overwrite or blank the current one's, because neither can name
 * the other's key.
 *
 * A session that mints no login id — `bearerTokenAuth()`, a hand-rolled
 * {@link SessionSource}, a gateway running with no auth at all — keeps the bare
 * key, which is the single entry it had before this was addressed.
 *
 * The id is minted per sign-in rather than per person, so two tabs that each
 * sign the same operator in separately are two logins and keep separate
 * transcripts. That is what the shared id meant before this too: the second
 * sign-in moved it, and the first tab was stale from then on.
 */
function storageKeyFor(baseKey: string, epoch: string | null): string {
  return epoch === null ? baseKey : `${baseKey}:${epoch}`
}

/**
 * Drops every conversations entry under this prefix except the one named.
 *
 * Addressing keeps another login's transcripts out of this tab's view; this is
 * what keeps them off the disk. It runs when a store takes an address, so what a
 * previous operator left behind goes at the next sign-in rather than waiting for
 * them to come back — and the unsuffixed entry written before the key carried a
 * login goes with it, since there is no way to tell whose it was and guessing
 * would be the disclosure this exists to prevent. It is also what bounds the
 * number of keys: one login signs in, one entry remains.
 *
 * Needs an enumerable storage, which `localStorage` is. A host storage without
 * `length` and `key` keeps whatever else it holds — the address a store is
 * leaving is still removed by name, which is the entry that matters.
 *
 * Like every other access here it is wrapped: a storage that throws on
 * enumeration, as one can in a privacy mode, must cost the panel its tidying up
 * and nothing else. This runs while a store is being created and again mid
 * sign-in, so an escaping error would take the whole panel with it.
 */
function dropOtherLogins(
  storage: ConversationStorage | null,
  baseKey: string,
  keep: string,
): void {
  if (!storage?.removeItem) return

  try {
    if (typeof storage.key !== 'function' || typeof storage.length !== 'number') return

    // Collected first: removing mid-iteration renumbers everything after it.
    const doomed: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      if (name === null || name === keep) continue
      if (name === baseKey || name.startsWith(`${baseKey}:`)) doomed.push(name)
    }

    for (const name of doomed) removePersisted(storage, name)
  } catch {
    // Same as a failed write: nothing here is load-bearing.
  }
}

/**
 * Anything unreadable is discarded rather than repaired: the stored shape can
 * predate a release, and losing local history is a far better failure than
 * booting the panel into a broken state.
 *
 * A `null` key is a store with no address — see the `key` local in
 * {@link createConversationStore} — and reads back as empty.
 */
function readPersisted(storage: ConversationStorage | null, key: string | null): ConversationState {
  if (!storage || key === null) return initialState
  try {
    const raw = storage.getItem(key)
    if (!raw) return initialState
    const parsed = JSON.parse(raw) as Partial<ConversationState>
    const conversations = Array.isArray(parsed.conversations)
      ? parsed.conversations.filter(isConversation)
      : []
    const activeId
      = typeof parsed.activeId === 'string'
        && conversations.some((conversation) => conversation.id === parsed.activeId)
        ? parsed.activeId
        : null
    return { conversations, activeId }
  } catch {
    return initialState
  }
}

/** Keeps a full fleet dump out of every write. The in-memory copy is untouched. */
function trimForStorage(conversation: Conversation): Conversation {
  if (!conversation.messages.some((message) => message.tools?.length)) return conversation

  return {
    ...conversation,
    messages: conversation.messages.map((message) =>
      message.tools?.length
        ? {
            ...message,
            tools: message.tools.map((step) =>
              step.text === undefined || step.text.length <= MAX_PERSISTED_TOOL_TEXT_CHARS
                ? step
                : { ...step, text: `${step.text.slice(0, MAX_PERSISTED_TOOL_TEXT_CHARS)}…` },
            ),
          }
        : message,
    ),
  }
}

function serialize(state: ConversationState): string {
  return JSON.stringify({
    conversations: state.conversations.map(trimForStorage),
    activeId: state.activeId,
  })
}

function writePersisted(
  storage: ConversationStorage | null,
  key: string | null,
  payload: string,
): void {
  if (!storage || key === null) return
  try {
    storage.setItem(key, payload)
  } catch {
    // Quota exceeded or storage disabled mid-session. History is a convenience,
    // never a correctness requirement, so the live conversation continues.
  }
}

/** Takes the entry away rather than leaving an empty one. See {@link ConversationStorage}. */
function removePersisted(storage: ConversationStorage | null, key: string | null): void {
  if (key === null) return
  try {
    storage?.removeItem?.(key)
  } catch {
    // Same as a failed write: nothing here is load-bearing.
  }
}

function touch(conversation: Conversation, at: number): Conversation {
  return { ...conversation, updatedAt: at }
}

/** Newest first, capped — the order the Conversations view renders. */
function sortAndCap(conversations: Conversation[]): Conversation[] {
  return [...conversations].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS)
}

/**
 * Reconciles this tab's conversations with what another tab has just written.
 *
 * Union by id, newer `updatedAt` wins. Without it the last tab to act overwrites
 * the other's turns with its own staler snapshot — and since the gateway keeps no
 * history, that is permanent loss rather than a cache miss.
 *
 * The trade-off is deliberate: a conversation deleted in one tab can come back
 * from the other tab's copy, because "absent" and "never seen" are the same thing
 * in a union. Resurrecting a transcript is the recoverable direction; losing one
 * is not.
 */
export function mergeConversations(mine: Conversation[], theirs: Conversation[]): Conversation[] {
  const byId = new Map(mine.map((conversation) => [conversation.id, conversation]))

  for (const other of theirs) {
    const own = byId.get(other.id)
    if (!own || other.updatedAt > own.updatedAt) byId.set(other.id, other)
  }

  return sortAndCap([...byId.values()])
}

/**
 * A conversation store, plus the listeners it holds on things that outlive it.
 *
 * The session and the `storage` event are both global, so a store that is
 * thrown away without `destroy` stays reachable from them — and keeps whatever
 * it was holding. The singleton never needs it; anything built by the factory
 * does, when its owner goes away.
 */
export type ConversationStoreApi = StoreApi<ConversationStore> & { destroy: () => void }

/**
 * Factory for an isolated conversation store. Tests and SSR should use this;
 * runtime code binds to the singleton {@link conversationStore}.
 */
export function createConversationStore(
  options: ConversationStoreOptions = {},
): ConversationStoreApi {
  const baseKey = options.storageKey ?? CONVERSATION_STORAGE_KEY
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const teardown: Array<() => void> = []

  /**
   * Where this tab's transcripts live: the base key with the login that owns
   * them on the end (see {@link storageKeyFor}).
   *
   * `null` means no address: this tab has signed out, or watched its entry be
   * taken away, and so neither reads nor writes until the next sign-in gives it
   * one.
   */
  let key: string | null = null

  /**
   * The login *this tab* is in.
   *
   * Read from the shared id once, at construction, which is the one moment it
   * certainly answers that: a tab is built inside whatever login its browser is
   * in, and its own token has not arrived yet. From then on it moves only when a
   * login begins or ends *here* — `subscribeToSessionEpoch` is per-tab and hears
   * nothing from another window.
   *
   * Polling `currentSessionEpoch()` instead would ask a different question. The
   * id is shared, so once another tab signs a second operator in it answers
   * "which login did this browser last begin", and a tab still holding a token
   * from the session before would address, read and write the new operator's
   * entry.
   */
  let ownEpoch = currentSessionEpoch()
  key = storageKeyFor(baseKey, ownEpoch)
  dropOtherLogins(storage, baseKey, key)

  teardown.push(subscribeToSessionEpoch((epoch) => {
    ownEpoch = epoch
  }))

  const store = createStore<ConversationStore>((set, get) => ({
    ...readPersisted(storage, key),

    create: (id, at) => {
      const conversationId = id ?? uuid()
      const createdAt = at ?? Date.now()
      set((state) => ({
        conversations: sortAndCap([newConversation(conversationId, createdAt), ...state.conversations]),
        activeId: conversationId,
      }))
      return conversationId
    },

    select: (id) => {
      if (!get().conversations.some((conversation) => conversation.id === id)) return
      set({ activeId: id })
    },

    remove: (id) => {
      set((state) => {
        const conversations = state.conversations.filter((conversation) => conversation.id !== id)
        return {
          conversations,
          activeId: state.activeId === id ? (conversations[0]?.id ?? null) : state.activeId,
        }
      })
    },

    setSessionId: (id, sessionId) => {
      set((state) => ({
        conversations: state.conversations.map((conversation) =>
          conversation.id === id ? { ...conversation, sessionId } : conversation,
        ),
      }))
    },

    appendMessage: (id, message) => {
      set((state) => ({
        conversations: sortAndCap(
          state.conversations.map((conversation) => {
            if (conversation.id !== id) return conversation
            const messages = [...conversation.messages, message].slice(-MAX_MESSAGES_PER_CONVERSATION)
            const title
              = conversation.messages.length === 0 && message.role === MESSAGE_ROLE.USER
                ? deriveTitle(message.text)
                : conversation.title
            return touch({ ...conversation, messages, title }, message.at)
          }),
        ),
      }))
    },

    updateMessage: (id, messageId, patch) => {
      set((state) => ({
        conversations: state.conversations.map((conversation) => {
          if (conversation.id !== id) return conversation
          return {
            ...conversation,
            messages: conversation.messages.map((message) =>
              message.id === messageId ? { ...message, ...patch } : message,
            ),
          }
        }),
      }))
    },

    /* The write the `set` triggers lands first and is then taken away: an
     * entry holding `{"conversations":[]}` is as empty as no entry, but a
     * removal is what the other tabs can recognise as deliberate.
     *
     * No ownership test on the way: the only entry this store can name is its
     * own login's. */
    reset: () => {
      set({ ...initialState })
      removePersisted(storage, key)
    },
  }))

  // The last payload written or read, so an unchanged state is not written again —
  // and, with the cross-tab listener below, so two tabs cannot ping-pong identical
  // writes at each other forever.
  let persisted = serialize(store.getState())

  teardown.push(
    store.subscribe((state) => {
      const payload = serialize(state)
      if (payload === persisted) return
      persisted = payload
      writePersisted(storage, key, payload)
    }),
  )

  /**
   * Empties this store without writing anything back — and without touching
   * storage.
   *
   * Removing the entry here would be acting on someone else's removal, and a
   * `storage` event can arrive late: a background tab resumes long after the
   * sign-out it describes, by which time the operator may have signed in again
   * and started a conversation. Deleting then would take the new session's
   * history, and the removal would propagate back to the tab that owns it. The
   * tab that signed out already removed the entry; every other tab only has to
   * stop showing what it still holds.
   */
  const discard = () => {
    persisted = serialize(initialState)
    store.setState({ ...initialState })
  }

  /**
   * Leave this tab's login: give up the address, and the id it was named after.
   *
   * The two go together. Keeping the id would let a restore that lands
   * afterwards rebuild the very address that was just retired — and sweep the
   * disk on its authority, deleting the entry of whoever signed in since. A tab
   * that has been told its login is over knows nothing about the browser's
   * current one, and claiming otherwise is what every version of this bug has
   * had in common.
   *
   * It takes a local sign-in to come back from here, which mints an id this tab
   * watches being minted.
   */
  const retire = () => {
    key = null
    ownEpoch = null
  }

  /**
   * Move to the login that has just signed in here.
   *
   * Taking an address is the same act at a sign-in as it is at construction:
   * drop the one being left, sweep the rest, and read back whatever is at the
   * new one. An address carries a login id nothing else can name, and the id is
   * minted per sign-in, so what is there was written by a tab of *this* sign-in
   * — another window of the same operator — and belongs on screen. A new login
   * reads an address nobody has written yet, which is why this needs no clearing
   * step to keep one operator's transcripts from the next.
   *
   * Erasing the new address instead would make a second tab joining a session
   * destructive: a tab opened before the sign-in, restoring the same cookie
   * afterwards, would delete the transcript the tab that signed in had already
   * saved — and that tab, watching its own entry go, would give its address up
   * and stop saving.
   *
   * The same login coming back addresses the same key and is left alone
   * entirely. That is what a reload is: the access token is not persisted, so
   * `restore()` makes one appear where there was none.
   *
   * Only a *known* id names a login. Two absent ids prove nothing —
   * `bearerTokenAuth()` mints none, and a host may supply a hand-rolled
   * {@link SessionSource} that does not either — so a sign-in with no id clears
   * the bare key rather than reading it back, which is what it did before the
   * key carried a login at all. No signal means clear.
   */
  const adopt = (epoch: string | null) => {
    const next = storageKeyFor(baseKey, epoch)
    if (epoch !== null && next === key) return

    // The address being left, which is this tab's own: either a previous login
    // of this browser, or the bare key it held before anyone signed in. Neither
    // can be attributed to the operator now at the keyboard.
    removePersisted(storage, key)
    key = next

    if (epoch === null) {
      /* No id names this tab's login — `bearerTokenAuth()` mints none, and so
       * does a session restored by a tab that was not present for the sign-in.
       * The bare key names nobody, so what is there cannot be shown. Nor is
       * anything swept: not knowing which login this is, is not grounds to
       * delete the one that is signed in elsewhere. */
      store.getState().reset()
      return
    }

    dropOtherLogins(storage, baseKey, next)
    const adopted = readPersisted(storage, next)
    persisted = serialize(adopted)
    store.setState({ ...adopted })
  }

  /**
   * Another tab wrote this login's key: merge its conversations in rather than
   * letting whichever tab acts last overwrite the other.
   *
   * No sender check. The event can only be about an entry this tab owns, since
   * that is the only key it listens for and no other login can name it — so
   * whoever wrote it is another tab of this same operator.
   *
   * Only wired up for real `localStorage`, because the `storage` event describes
   * nothing else — an injected storage (tests, SSR) has no cross-tab notion at all.
   */
  if (storage && storage === globalThis.localStorage && typeof globalThis.addEventListener === 'function') {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea && event.storageArea !== globalThis.localStorage) return
      // A null key is `localStorage.clear()`, which drops ours too.
      if (event.key !== null && event.key !== key) return

      /* The entry was taken away, which only `reset()` and `localStorage.clear()`
       * do. That is an act, where an empty record is merely a state — so it is
       * the one case the union below must not undo, and the one that carries a
       * sign-out in another tab across to this one.
       *
       * Read off the event rather than from storage: a third tab finishing a turn
       * in between would have written the key back, and re-reading would then see
       * a transcript and merge where it should be clearing. */
      if (event.key === null || event.newValue === null) {
        discard()
        /* It was this login's own entry, since that is the only key this tab
         * listens for. Only a sign-out removes one, and a sign-out is
         * browser-wide, so this tab is past the end of its session however live
         * the token it still holds in memory looks: it gives the address up
         * rather than writing the transcript back under a login that has ended.
         * `localStorage.clear()` — the null key — says nothing about the
         * session, so that one only empties the view. */
        if (event.key !== null) retire()
        return
      }

      const external = readPersisted(storage, key)
      const merged = mergeConversations(store.getState().conversations, external.conversations)
      persisted = serialize({ conversations: merged, activeId: store.getState().activeId })
      // The other tab's `activeId` is about its own window, so ours is kept.
      store.setState({ conversations: merged })
    }
    globalThis.addEventListener('storage', onStorage)
    teardown.push(() => globalThis.removeEventListener('storage', onStorage))
  }

  const session = options.session === undefined ? defaultSession() : options.session
  if (session) {
    teardown.push(
      bindToSession(session, (signedIn) => {
        if (signedIn) {
          adopt(ownEpoch)
          return
        }
        /* Signing out: take this tab's own entry away — the operator asked to
         * leave, and what they typed must not be here for whoever sits down
         * next — and then retire, so nothing is written back under a login that
         * has ended. */
        store.getState().reset()
        retire()
      }),
    )
  }

  return Object.assign(store, {
    destroy: () => {
      for (const off of teardown.splice(0)) off()
    },
  })
}

/**
 * Reports every crossing of the session boundary.
 *
 * Signing out and signing in both cross it; a token merely rotating does not,
 * so a silent refresh keeps its history. Only a change is reported — the token
 * read at bind time is a starting point, never a crossing in itself — which is
 * what lets a gateway running without auth, where the token is always `null`,
 * keep history indefinitely.
 *
 * Bound when the store is created rather than from a component, because the
 * panel is unmounted for the whole of the sign-in page it needs to watch.
 *
 * Presence is the signal, not the token's value, because a rotating token says
 * nothing about who holds it. That puts the burden on a provider never to swap
 * one operator's token for another's in place — the bundled ones clear the
 * store first, so signing in is always `null` and then a token — and a custom
 * provider that writes a new identity straight over the old one must call
 * {@link ConversationActions.reset} itself.
 *
 * What a sign-in means for the transcripts is the caller's to decide, and is a
 * question about the address rather than about the token: see `adopt` in
 * {@link createConversationStore}. A token appearing is also what a reload looks
 * like, now that the access token is not persisted — the cookie restores a
 * session the page had no memory of — and those two are indistinguishable from
 * here.
 */
function bindToSession(session: SessionSource, onCross: (signedIn: boolean) => void): () => void {
  let signedIn = session.getToken() !== null

  return session.subscribe((token) => {
    const nowSignedIn = token !== null
    if (nowSignedIn === signedIn) return
    signedIn = nowSignedIn
    onCross(nowSignedIn)
  })
}

/**
 * Module-level singleton holding every conversation the current operator has had
 * in this browser. React subscribers bind to it through `useConversations`.
 *
 * "Current" is enforced, not assumed: it follows the `authStore` session and is
 * emptied on both sides of a sign-out. Created at import, so the session is
 * watched from the moment the host's bundle loads rather than from whenever the
 * panel first mounts.
 */
export const conversationStore = createConversationStore()
