import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  beginSessionEpoch,
  currentSessionEpoch,
  endSessionEpoch,
  subscribeToSessionEpoch,
} from './session-epoch.js'

/** The house pattern here: `environment: 'node'`, so storage is stubbed. */
function stubStorage(): Map<string, string> {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
  })
  return data
}

let stored: Map<string, string>

beforeEach(() => {
  stored = stubStorage()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('session epoch', () => {
  it('mints an id a sign-in can be told apart by', () => {
    const first = beginSessionEpoch()
    expect(currentSessionEpoch()).toBe(first)

    const second = beginSessionEpoch()
    expect(second).not.toBe(first)
    expect(currentSessionEpoch()).toBe(second)
  })

  it('leaves nothing behind when the login ends', () => {
    beginSessionEpoch()
    endSessionEpoch()

    expect(currentSessionEpoch()).toBeNull()
  })
})

/**
 * The id is shared by every tab, so reading it answers "which login did this
 * browser last begin" — not "which login is this tab's session". A subscriber
 * hears only what happened in its own tab, which is the second question, and
 * the one per-session state has to answer before it can attribute anything.
 */
describe('subscribeToSessionEpoch', () => {
  it('tells a listener in this tab which login has begun', () => {
    const heard = vi.fn()
    const off = subscribeToSessionEpoch(heard)

    const epoch = beginSessionEpoch()

    expect(heard).toHaveBeenCalledWith(epoch)
    off()
  })

  it('tells it the login has ended', () => {
    const heard = vi.fn()
    const off = subscribeToSessionEpoch(heard)

    beginSessionEpoch()
    endSessionEpoch()

    expect(heard).toHaveBeenLastCalledWith(null)
    off()
  })

  it('says nothing about a session merely read back', () => {
    beginSessionEpoch()
    const heard = vi.fn()
    const off = subscribeToSessionEpoch(heard)

    currentSessionEpoch()

    expect(heard, 'a restore or a refresh begins nothing').not.toHaveBeenCalled()
    off()
  })

  it('does not follow the shared id when another tab moves it', () => {
    // What a sign-in in another tab looks like from this one: the value in
    // storage changes under it. Nothing here listens for that, deliberately —
    // a `storage` listener would make the subscription cross-tab and lose the
    // only thing it is for.
    const heard = vi.fn()
    const off = subscribeToSessionEpoch(heard)

    stored.set('mdk:auth:epoch', 'begun-in-another-tab')

    expect(currentSessionEpoch(), 'the shared id has moved').toBe('begun-in-another-tab')
    expect(heard, 'and this tab was not told').not.toHaveBeenCalled()
    off()
  })

  it('stops when unsubscribed', () => {
    const heard = vi.fn()
    subscribeToSessionEpoch(heard)()

    beginSessionEpoch()

    expect(heard).not.toHaveBeenCalled()
  })

  it('announces even when storage refused the write', () => {
    // A listener is being told which login its own tab is in, which is true
    // whether or not the id reached disk.
    const heard = vi.fn()
    const off = subscribeToSessionEpoch(heard)
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('SecurityError')
      },
      removeItem: () => {},
    })

    const epoch = beginSessionEpoch()

    expect(heard).toHaveBeenCalledWith(epoch)
    off()
  })
})
