/**
 * Cleanup for the `mdk:auth:session` flag development builds before 0.15.0
 * wrote, and a note on why it is gone.
 *
 * The flag recorded whether this browser had signed in, so `restore()` could
 * skip a refresh call it believed would come back 401 — a red console error on
 * every load of an app nobody has signed into. It held no token and no secret.
 *
 * It was removed because the saving was a console line and the cost was a class
 * of bug that bit three times, each time the same shape: **the flag records
 * what this page saw, and a session can begin where this page cannot see it.**
 * The Gateway's OAuth callback sets the refresh cookie and redirects back, so
 * the page runs no sign-in and learns nothing.
 *
 *   1. No flag at all read as "no session", so every OAuth sign-in was skipped.
 *   2. Reading an absent flag as "unknown" fixed that, but a visitor who loaded
 *      the app before signing in already had a refresh answered 401, which
 *      wrote the negative — and that outlived the OAuth round trip that
 *      followed it.
 *   3. Clearing the negative when leaving for the identity app fixed the flows
 *      this repo owns, and left the trap set for any app that navigates to
 *      `/oauth/google` itself.
 *
 * Each fix was correct and none of them addressed the premise. `restore()` now
 * always asks the Gateway, which is the only answer that cannot be stale: the
 * cookie is the source of truth, and it is the Gateway's to read. A first visit
 * costs one 401.
 */

/** The flag those builds wrote; no release wrote it. Kept only so {@link forgetSessionHint} can clean it up. */
const SESSION_HINT_KEY = 'mdk:auth:session'

/**
 * Remove the flag an earlier version left behind.
 *
 * Nothing reads it any more, so this is tidiness rather than correctness —
 * but a key this package stopped using should not sit in a consumer's
 * `localStorage` forever. Unconditional, unlike the access-token purge: this
 * key is this package's alone and carries no session, so clearing it cannot
 * cost another provider anything.
 */
export const forgetSessionHint = (): void => {
  try {
    globalThis.localStorage?.removeItem(SESSION_HINT_KEY)
  } catch {
    // Storage blocked: there was nothing readable to clean up.
  }
}
