import { mdkFetch } from '@tetherto/mdk-ui-foundation'

import type { Hottest } from '../../plugin/types'

export type { Hottest }

export const hottestQueryKey = (url: string) => ['thermal', 'hottest', url] as const

export const fetchHottest = (url: string): Promise<Hottest> => mdkFetch<Hottest>(url)
