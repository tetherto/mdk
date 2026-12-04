import { type ComponentType, createContext, type ReactNode, useContext } from 'react'

import type { QueryView } from './query-view'

export type QueryGateOptions = {
  /** Names the gate in errors and in `withGate`'s display name, e.g. "Site" */
  name: string
  /** Shown while the resource loads. Nothing when omitted */
  loading?: ReactNode
  /** Shown instead of the page when the resource fails to load, from the error line */
  error: (message: string) => ReactNode
}

export type QueryGate<T> = {
  /** Renders `children` once the resource is ready, and `loading` or `error` until then */
  Gate: ComponentType<{ children: ReactNode }>
  /** The resource, inside a `Gate`. Throws outside one, so a page that forgot the gate fails loudly */
  useGated: () => T
  /** Wraps a page in a `Gate`, e.g. for a route table */
  withGate: <P extends object>(Page: ComponentType<P>) => ComponentType<P>
}

const NOT_SET = Symbol('query-gate-not-set')

/**
 * Loads one resource before anything under it renders (the site, the app's config), with a
 * loading and an error state, then hands it down through context: a page reads it with
 * `useGated()` and never sees it missing. The hook's own cache is shared, so a second gate
 * for the same resource does not read it again.
 *
 * @example
 * ```tsx
 * const site = createQueryGate(useSite, {
 *   name: 'Site',
 *   loading: <Loader />,
 *   error: (message) => <ErrorCard title="The reporting app is not reachable" error={message} />,
 * })
 * export const useSiteInfo = site.useGated
 * export const withSite = site.withGate
 * ```
 *
 * @category data
 */
export const createQueryGate = <T,>(
  useView: () => QueryView<T>,
  { name, loading = null, error }: QueryGateOptions,
): QueryGate<T> => {
  const GateContext = createContext<T | typeof NOT_SET>(NOT_SET)

  const Gate = ({ children }: { children: ReactNode }): ReactNode => {
    const view = useView()
    if (view.status === 'loading') return loading
    if (view.status === 'error') return error(view.message)
    return <GateContext.Provider value={view.data}>{children}</GateContext.Provider>
  }
  Gate.displayName = `${name}Gate`

  const useGated = (): T => {
    const value = useContext(GateContext)
    if (value === NOT_SET) throw new Error(`use${name} is only available inside its ${name}Gate`)
    return value
  }

  const withGate = <P extends object>(Page: ComponentType<P>): ComponentType<P> => {
    const WithGate = (props: P): ReactNode => (
      <Gate>
        <Page {...props} />
      </Gate>
    )
    WithGate.displayName = `With${name}(${Page.displayName ?? Page.name})`
    return WithGate
  }

  return { Gate, useGated, withGate }
}
