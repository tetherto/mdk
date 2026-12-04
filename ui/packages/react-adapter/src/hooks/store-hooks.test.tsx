import {
  authStore,
  bearerTokenAuth,
  createAuthStore,
  devicesStore,
  noAuth,
  notificationStore,
} from '@tetherto/mdk-ui-foundation'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { MdkProvider } from '../provider/mdk-provider'
import { useCheckPerm } from './use-permissions'
import { useAuth, useDevices, useNotifications, useTimezone } from './store-hooks'

describe('store hooks', () => {
  it('useAuth re-renders when the underlying store updates', () => {
    authStore.getState().reset()
    const { result } = renderHook(() => useAuth())
    expect(result.current.token).toBeNull()
    act(() => {
      result.current.setToken('abc')
    })
    expect(result.current.token).toBe('abc')
    act(() => {
      result.current.reset()
    })
  })

  it('useDevices reflects mutations', () => {
    devicesStore.getState().setResetSelections()
    const { result } = renderHook(() => useDevices())
    act(() => {
      result.current.setSelectDevice({ id: 'x' })
    })
    expect(result.current.selectedDevices.map((d) => d.id)).toContain('x')
    act(() => {
      result.current.setResetSelections()
    })
  })

  it('useNotifications reflects increments', () => {
    notificationStore.getState().reset()
    const { result } = renderHook(() => useNotifications())
    act(() => {
      result.current.increment()
    })
    expect(result.current.count).toBe(1)
    act(() => {
      result.current.reset()
    })
  })

  it('useTimezone reflects updates', () => {
    const { result } = renderHook(() => useTimezone())
    act(() => {
      result.current.setTimezone('UTC')
    })
    expect(result.current.timezone).toBe('UTC')
  })
})

describe('useAuth and the provider’s store', () => {
  const withAuth =
    (auth: Parameters<typeof MdkProvider>[0]['auth']) =>
    ({ children }: { children: ReactNode }) => <MdkProvider auth={auth}>{children}</MdkProvider>

  it('reads and writes the store the provider was built with, leaving the singleton alone', () => {
    authStore.getState().reset()
    const store = createAuthStore()

    const { result } = renderHook(() => useAuth(), {
      wrapper: withAuth(bearerTokenAuth({ store })),
    })

    act(() => result.current.setToken('in-memory'))

    expect(result.current.token).toBe('in-memory')
    expect(store.getState().token).toBe('in-memory')
    expect(authStore.getState().token, 'nothing should reach the persisted singleton').toBeNull()
  })

  it('carries permissions through useCheckPerm from the provider’s store', () => {
    authStore.getState().reset()
    const store = createAuthStore()
    store.getState().setPermissions({ caps: ['features'] })

    const { result } = renderHook(() => useCheckPerm({ cap: 'features' }), {
      wrapper: withAuth(bearerTokenAuth({ store })),
    })

    expect(result.current, 'the cap lives only in the provider’s store').toBe(true)
  })

  it('falls back to the singleton for a provider that holds no store', () => {
    authStore.getState().reset()
    authStore.getState().setToken('singleton')

    const { result } = renderHook(() => useAuth(), { wrapper: withAuth(noAuth()) })

    expect(result.current.token).toBe('singleton')
    authStore.getState().reset()
  })
})
