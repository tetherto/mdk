import { toQueryView, useMdkApp, useQuery } from '@tetherto/mdk-react-adapter'

import { fetchHottest, hottestQueryKey } from '../data/hottest'

export type HottestView =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; rows: Array<{ deviceId: string; temperatureC: number }> }

export const useHottest = (limit = 10): HottestView => {
  const { apiUrl } = useMdkApp()
  const url = apiUrl(`/api/thermal/hottest?limit=${limit}`)
  const query = useQuery({ queryKey: hottestQueryKey(url), queryFn: () => fetchHottest(url), retry: false })
  const view = toQueryView(query, url, { unreachableHint: 'Start the stack with `mdk run`.' })
  if (view.status !== 'ready') return view
  return { status: 'ready', rows: view.data.miners }
}
