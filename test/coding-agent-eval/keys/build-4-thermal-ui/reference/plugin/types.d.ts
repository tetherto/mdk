export type AppRequest = {
  params: Record<string, string>
  query: Record<string, string | string[] | undefined>
  body?: unknown
  headers: Record<string, string | string[] | undefined>
}

export type Summary = {
  ok: boolean
  kernelConnected: boolean
  workerCount: number
  deviceCount: number
  workers: Array<{ workerId: string; devices: number }>
}

/** What `GET /api/thermal/hottest` returns (`controllers/hottest.js`). */
export type Hottest = {
  miners: Array<{ deviceId: string; temperatureC: number }>
}
