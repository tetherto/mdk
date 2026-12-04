/**
 * An id for "the login this browser is currently inside".
 *
 * Minted when someone actually signs in, left alone when an existing session
 * is merely renewed or restored, and dropped on sign-out. It is not a
 * credential: it proves nothing and grants nothing, it only lets per-session
 * state tell *whose* session it belongs to.
 *
 * Why it exists. `@tetherto/mdk-ui-agent` keeps chat transcripts per operator
 * and has to clear them when the operator changes. It used to infer that from
 * the access token appearing — `null` to non-`null` meant a new sign-in — which
 * worked only because the token was persisted, so a reload looked like a
 * session that had never ended. Now that the token is held in memory, every
 * reload starts at `null` and would read as a new operator, deleting the
 * transcripts the page had just loaded.
 *
 * Presence cannot answer the question, because the interesting cases are
 * identical from the page's side: a reload and a different person signing in
 * both look like a token appearing where there was none. Only the thing that
 * mints the id knows which happened, so that is where it is recorded.
 */

const SESSION_EPOCH_KEY = 'mdk:auth:epoch'

const randomId = (): string => {
  const source = globalThis.crypto as Crypto | undefined
  if (typeof source?.randomUUID === 'function') return source.randomUUID()
  if (typeof source?.getRandomValues === 'function') {
    return [...source.getRandomValues(new Uint8Array(8))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  }
  /* No WebCrypto: fall back to a value that is merely unlikely to repeat.
   * Unlike the OAuth `state` nonce this guards no security boundary — the
   * worst a collision costs is a transcript that outlives its operator, and
   * refusing to sign in would be the larger harm. */
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/**
 * Begin a new login. Call this where a person actually signs in — not on a
 * token refresh, and not on `restore()`, which is the same session coming
 * back.
 */
export const beginSessionEpoch = (): string => {
  const epoch = randomId()
  try {
    globalThis.localStorage?.setItem(SESSION_EPOCH_KEY, epoch)
  } catch {
    /* Storage blocked. Per-session state then compares `null` to `null` and
     * keeps what it has, which is the same behaviour as before this existed. */
  }
  return epoch
}

/** The current login's id, or `null` when nobody is signed in here. */
export const currentSessionEpoch = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(SESSION_EPOCH_KEY) ?? null
  } catch {
    return null
  }
}

/** End the current login, on sign-out or a refresh the backend refused. */
export const endSessionEpoch = (): void => {
  try {
    globalThis.localStorage?.removeItem(SESSION_EPOCH_KEY)
  } catch {
    // Storage blocked: nothing was recorded to drop.
  }
}
