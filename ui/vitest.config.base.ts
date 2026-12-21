/**
 * Test settings every package's `vitest.config.js` shares.
 */

/**
 * Node arguments for the test workers. Node 25+ puts its own `localStorage` and
 * `sessionStorage` on the global, which read `undefined` without
 * `--localstorage-file` and shadow the DOM environment's, so every spec touching
 * storage fails. Turned off with the pre-25 flag name, since Node 24 rejects
 * `--no-webstorage` and would fail to start the workers at all.
 */
export const testExecArgv: string[] = ['--no-experimental-webstorage']

/**
 * Environment for the test workers. Pins the timezone so specs that print local
 * dates and times (chart tooltips, tick labels) assert the same literals on every
 * machine and in CI, instead of whatever zone the host happens to be in.
 *
 * `test.env` alone is not enough: under `pool: 'threads'` each worker gets its own
 * copy of `process.env`, but the timezone is process-wide, so it is also set here,
 * in the main process, when a config imports this file and before any worker starts.
 */
export const testEnv: Record<string, string> = { TZ: 'UTC' }
process.env.TZ = testEnv.TZ
