import { describe, expect, it } from 'vitest'
import {
  extractAuthTokenFromUrl,
  extractOauthStateFromUrl,
  stripAuthTokenFromUrl,
} from '../url-utils'

describe('extractAuthTokenFromUrl', () => {
  it('returns the token from a leading-? query string', () => {
    expect(extractAuthTokenFromUrl('?authToken=abc.def.ghi')).toBe('abc.def.ghi')
  })

  it('returns the token from a bare query string (no leading ?)', () => {
    expect(extractAuthTokenFromUrl('authToken=abc.def.ghi')).toBe('abc.def.ghi')
  })

  it('returns the token when other params are present', () => {
    expect(extractAuthTokenFromUrl('?foo=1&authToken=xyz&bar=2')).toBe('xyz')
  })

  it('extracts from a full URL by trimming everything before ?', () => {
    expect(extractAuthTokenFromUrl('http://localhost:3030/?authToken=t1')).toBe('t1')
  })

  it('returns null when the param is missing', () => {
    expect(extractAuthTokenFromUrl('?foo=1')).toBeNull()
  })

  it('returns null for an empty input', () => {
    expect(extractAuthTokenFromUrl('')).toBeNull()
  })

  it('returns null when the param exists but is blank', () => {
    expect(extractAuthTokenFromUrl('?authToken=')).toBeNull()
  })

  it('trims surrounding whitespace rather than carrying it into a header', () => {
    expect(extractAuthTokenFromUrl('?authToken=%20abc%20')).toBe('abc')
  })

  it('returns null for a whitespace-only token', () => {
    expect(extractAuthTokenFromUrl('?authToken=%20%20')).toBeNull()
  })

  it('rejects a token carrying interior whitespace', () => {
    expect(extractAuthTokenFromUrl('?authToken=abc%20def')).toBeNull()
  })

  it('rejects a token carrying control characters — a header-injection shape', () => {
    expect(extractAuthTokenFromUrl('?authToken=abc%0D%0AX-Injected:%201')).toBeNull()
  })

  it('rejects a token longer than the 4 KB cap', () => {
    expect(extractAuthTokenFromUrl(`?authToken=${'a'.repeat(4097)}`)).toBeNull()
    expect(extractAuthTokenFromUrl(`?authToken=${'a'.repeat(4096)}`)).toHaveLength(4096)
  })
})

describe('extractOauthStateFromUrl', () => {
  it('returns the state nonce alongside a token', () => {
    expect(extractOauthStateFromUrl('?authToken=t1&state=n1')).toBe('n1')
  })

  it('returns null when no state is present', () => {
    expect(extractOauthStateFromUrl('?authToken=t1')).toBeNull()
  })

  it('returns null for a blank state', () => {
    expect(extractOauthStateFromUrl('?state=')).toBeNull()
  })
})

describe('stripAuthTokenFromUrl', () => {
  it('removes the authToken param and preserves the rest', () => {
    expect(stripAuthTokenFromUrl('?foo=1&authToken=xyz&bar=2')).toBe('?foo=1&bar=2')
  })

  it('returns an empty string when authToken was the only param', () => {
    expect(stripAuthTokenFromUrl('?authToken=xyz')).toBe('')
  })

  it('removes the state nonce too — it is spent once bootstrap has read it', () => {
    expect(stripAuthTokenFromUrl('?authToken=xyz&state=n1&tab=live')).toBe('?tab=live')
  })

  it('removes a stray state even with no token beside it', () => {
    expect(stripAuthTokenFromUrl('?state=n1')).toBe('')
  })

  it('returns the input unchanged when the param is absent', () => {
    expect(stripAuthTokenFromUrl('?foo=1')).toBe('?foo=1')
  })

  it('preserves the leading-? style of the input', () => {
    expect(stripAuthTokenFromUrl('foo=1&authToken=xyz')).toBe('foo=1')
  })

  it('handles empty input', () => {
    expect(stripAuthTokenFromUrl('')).toBe('')
  })
})
