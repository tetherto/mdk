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
 */

import { currentSessionEpoch } from '@tetherto/mdk-ui-foundation'
import { getActiveAuthStore, subscribeToActiveAuthStore } from '@tetherto/mdk-ui-foundation/store'
import { createStore } from 'zustand/vanilla'
import type { StoreApi } from 'zustand/vanilla'

import type { ToolStep } from './turn'
import { uuid } from './uuid'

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
 * `removeItem` is optional so an existing custom storage still satisfies the
 * type. Without one, {@link ConversationActions.reset} can only overwrite the
 * entry with an empty record rather than take it away — the content is gone
 * either way, which is the part that matters.
 */
export type ConversationStorage = Pick<Storage, 'getItem' | 'setItem'> &
  Partial<Pick<Storage, 'removeItem'>>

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
 * Anything unreadable is discarded rather than repaired: the stored shape can
 * predate a release, and losing local history is a far better failure than
 * booting the panel into a broken state.
 */
/** The login id stored beside the transcripts, if any. */
function readPersistedEpoch(storage: ConversationStorage | null, key: string): string | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const { epoch } = JSON.parse(raw) as { epoch?: unknown }
    return typeof epoch === 'string' ? epoch : null
  } catch {
    return null
  }
}

function readPersisted(storage: ConversationStorage | null, key: string): ConversationState {
  if (!storage) return initialState
  try {
    const raw = storage.getItem(key)
    if (!raw) return initialState
    const parsed = JSON.parse(raw) as Partial<ConversationState> & { epoch?: unknown }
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

function serialize(state: ConversationState, epoch: string | null): string {
  return JSON.stringify({
    conversations: state.conversations.map(trimForStorage),
    activeId: state.activeId,
    /* Which login wrote these. Read back on the next load to tell a reload
     * from a different operator — the two look identical from the token.
     *
     * The writing tab's own login, never `currentSessionEpoch()`: that id is
     * shared, so a tab left on a previous operator's session would stamp its
     * chats with whoever signed in last and every other tab would accept them
     * as its own. */
    epoch,
  })
}

function writePersisted(storage: ConversationStorage | null, key: string, payload: string): void {
  if (!storage) return
  try {
    storage.setItem(key, payload)
  } catch {
    // Quota exceeded or storage disabled mid-session. History is a convenience,
    // never a correctness requirement, so the live conversation continues.
  }
}

/** Takes the entry away rather than leaving an empty one. See {@link ConversationStorage}. */
function removePersisted(storage: ConversationStorage | null, key: string): void {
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
  const key = options.storageKey ?? CONVERSATION_STORAGE_KEY
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const teardown: Array<() => void> = []

  /**
   * Set once a sign-out has been seen here.
   *
   * A tab that has signed out must not take its history back from one that has
   * not. The union below exists so two tabs cannot overwrite each other, and it
   * would happily undo the clearing on the other tab's very next write.
   */
  let discarded = false

  /* Which login wrote what is on disk, read once before anything overwrites
   * it. `null` when nothing was stored, or when it predates this field. */
  const loadedEpoch = readPersistedEpoch(storage, key)

  /* Which login *this tab* belongs to. Read once at construction, when the
   * shared id still describes the operator who just opened this tab, and then
   * only ever updated from this tab's own session below. `currentSessionEpoch()`
   * cannot be consulted later instead: it lives in `localStorage` and is
   * therefore shared, so the moment another tab signs a different operator in,
   * every tab reads the new id and the comparison is against itself. */
  let ownEpoch = currentSessionEpoch()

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
     * removal is what the other tabs can recognise as deliberate. */
    reset: () => {
      set({ ...initialState })
      removePersisted(storage, key)
    },
  }))

  // The last payload written or read, so an unchanged state is not written again —
  // and, with the cross-tab listener below, so two tabs cannot ping-pong identical
  // writes at each other forever.
  let persisted = serialize(store.getState(), ownEpoch)

  teardown.push(
    store.subscribe((state) => {
      const payload = serialize(state, ownEpoch)
      if (payload === persisted) return
      persisted = payload
      /* A tab whose login is no longer the one signed in to this browser has
       * been left behind by a sign-out elsewhere. It keeps working off its own
       * token, but the entry belongs to whoever signed in after it, and writing
       * would replace their history with a previous operator's. Keep it in
       * memory for as long as this tab lives, and no further.
       *
       * A clear is judged on what it would erase rather than on the shared id.
       * For a storage with no `removeItem` the empty record is the only way
       * `reset()` has to take a transcript away (see {@link ConversationStorage}),
       * and the tab doing it is already stale by then: on a refused refresh
       * `passwordAuth` drops the token before it ends the shared session id.
       * So the test is ownership — a tab may blank the entry it wrote, and no
       * other. Letting every empty state through instead would allow a tab left
       * on a previous login to delete its last conversation and wipe the current
       * operator's saved history with it. */
      const erases = state.conversations.length === 0
      const stored = readPersistedEpoch(storage, key)
      const allowed = erases
        /* Its own entry, by either reading of "own": the one it has been
         * writing, or the one it loaded and has been showing since. The second
         * is what a change of operator clears — `onCross` moves the login
         * before `reset()` runs, so by then the entry being erased carries the
         * previous one. Both stop at the same place: once another login has
         * written, neither matches and the entry is not this tab's to blank. */
        ? stored === ownEpoch || stored === loadedEpoch
        : ownEpoch === currentSessionEpoch()
      if (!allowed) return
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
    persisted = serialize(initialState, ownEpoch)
    store.setState({ ...initialState })
  }

  /**
   * Another tab wrote the same key: merge its conversations in rather than letting
   * whichever tab acts last overwrite the other.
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
        return
      }

      /* Signed out here. Whatever the other tab still holds is the history this
       * store just dropped, and taking it back would undo the sign-out. */
      if (discarded) return

      /* A different login owns the entry now. Each tab keeps its own session, so
       * signing out and signing a second operator in elsewhere leaves this one
       * holding a live token while the key below belongs to somebody else —
       * merging would put one operator's transcripts, and their tool results, in
       * front of another. Clear instead, the same answer a sign-out gets. */
      if (readPersistedEpoch(storage, key) !== ownEpoch) {
        discard()
        return
      }

      const external = readPersisted(storage, key)
      const merged = mergeConversations(store.getState().conversations, external.conversations)
      persisted = serialize({ conversations: merged, activeId: store.getState().activeId }, ownEpoch)
      // The other tab's `activeId` is about its own window, so ours is kept.
      store.setState({ conversations: merged })
    }
    globalThis.addEventListener('storage', onStorage)
    teardown.push(() => globalThis.removeEventListener('storage', onStorage))
  }

  const session = options.session === undefined ? defaultSession() : options.session
  if (session) {
    teardown.push(
      bindToSession(
        store,
        session,
        (signedIn, epoch) => {
          discarded = !signedIn
          /* Signing out does not disown what this tab wrote: it is about to
           * erase exactly that entry, and the write guard checks ownership to
           * tell that clear apart from a stale tab blanking somebody else's.
           * A sign-in is a new owner, so the login moves then. */
          if (signedIn) ownEpoch = epoch
        },
        loadedEpoch,
      ),
    )
  }

  return Object.assign(store, {
    destroy: () => {
      for (const off of teardown.splice(0)) off()
    },
  })
}

/**
 * Discards the transcript whenever the session boundary is crossed.
 *
 * Signing out and signing in both cross it; a token merely rotating does not,
 * so a silent refresh and a restored session keep their history. Only a change
 * is acted on — the token read at bind time is a starting point, never a reason
 * to clear — which is what lets a reload of a signed-in session read its
 * transcript back, and lets a gateway running without auth (where the token is
 * always `null`) keep history indefinitely.
 *
 * Bound when the store is created rather than from a component, because the
 * panel is unmounted for the whole of the sign-in page it needs to watch.
 *
 * The limit worth knowing: a second tab open at sign-out keeps its own
 * in-memory token, since nothing propagates that today. The removal of the
 * storage entry still reaches it (see the `storage` listener above), so the
 * transcript goes even though that tab's session does not.
 *
 * Presence is the signal, not the token's value, because a rotating token says
 * nothing about who holds it. That puts the burden on a provider never to swap
 * one operator's token for another's in place — the bundled ones clear the
 * store first, so signing in is always `null` and then a token — and a custom
 * provider that writes a new identity straight over the old one must call
 * {@link ConversationActions.reset} itself.
 */
function bindToSession(
  store: StoreApi<ConversationStore>,
  session: SessionSource,
  onCross: (signedIn: boolean, epoch: string | null) => void,
  loadedEpoch: string | null,
): () => void {
  let signedIn = session.getToken() !== null
  /* Which login the transcripts on disk belong to. */
  let epoch = loadedEpoch

  return session.subscribe((token) => {
    const nowSignedIn = token !== null
    if (nowSignedIn === signedIn) return
    signedIn = nowSignedIn

    if (!nowSignedIn) {
      /* Signing out always clears: the operator asked to leave, and what they
       * typed must not be here for whoever sits down next. */
      epoch = null
      onCross(false, null)
      store.getState().reset()
      return
    }

    /* A token appearing is not by itself a change of operator. It is also
     * what a reload looks like, now that the access token is not persisted —
     * the cookie restores a session the page had no memory of. The login id
     * tells the two apart.
     *
     * Only a *known* id that matches counts as the same login. Two absent ids
     * prove nothing: `bearerTokenAuth()` mints none, and a host may supply a
     * hand-rolled `SessionSource` that does not either. Reading `null` as a
     * match there would hand the next operator the last one's transcripts,
     * which is the whole thing this subscription exists to prevent. No signal
     * means clear, as it did before the id existed. */
    const current = currentSessionEpoch()
    if (current !== null && current === epoch) return

    epoch = current
    onCross(true, current)
    store.getState().reset()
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
