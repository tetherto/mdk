import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * The running build's identity, shown in the user menu: this dashboard's
 * package.json version, and the git branch and commit it was built from.
 *
 * Handed to the browser as `VITE_*` variables, which Vite exposes on
 * `import.meta.env` in dev and build alike (a `define` would not reach client
 * code under the dev server). Kept apart from vite.config.ts, with no MDK
 * imports, so its spec runs without the MDK packages built.
 */

export const BUILD_INFO_ENV = [
  'VITE_APP_VERSION',
  'VITE_GIT_BRANCH',
  'VITE_GIT_COMMIT',
  'VITE_BUILD_TIME',
] as const

export type BuildInfoEnv = Record<(typeof BUILD_INFO_ENV)[number], string>

/** A git query's output, or '' outside a git checkout or without git. */
const git = (root: string, args: string[]): string => {
  try {
    return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return ''
  }
}

const packageVersion = (root: string): string => {
  try {
    const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      version?: unknown
    }
    return typeof version === 'string' ? version : ''
  } catch {
    return ''
  }
}

/** The build identity of the app at `root`; '' for what cannot be read. */
export const readBuildInfo = (root: string, now = new Date()): BuildInfoEnv => {
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])
  return {
    VITE_APP_VERSION: packageVersion(root),
    // A detached checkout (CI building a tag or commit) names no branch.
    VITE_GIT_BRANCH: branch === 'HEAD' ? '' : branch,
    VITE_GIT_COMMIT: git(root, ['rev-parse', 'HEAD']),
    VITE_BUILD_TIME: now.toISOString(),
  }
}

export interface ExposeBuildInfoOptions {
  /** Where the values go, and where values passed through the shell are read. */
  env?: NodeJS.ProcessEnv
  /**
   * The mode's `.env*` values (`loadEnv(mode, root, 'VITE_')`). Vite loads those
   * files after this runs and lets `process.env` win, so a value set there must
   * be left unset here or the read default would hide it.
   */
  fileEnv?: Record<string, string>
  now?: Date
}

/**
 * Sets each build-info variable that neither the environment nor the mode's
 * `.env*` files set already, so a build with no `.git` (a Docker context, a
 * tarball) can pass its own, e.g. `VITE_GIT_COMMIT=$CI_COMMIT_SHA npm run build`
 * or a line in `.env.production`.
 */
export const exposeBuildInfo = (
  root: string,
  { env = process.env, fileEnv = {}, now = new Date() }: ExposeBuildInfoOptions = {},
): void => {
  const info = readBuildInfo(root, now)
  for (const key of BUILD_INFO_ENV) {
    if (!env[key] && !fileEnv[key]) env[key] = info[key]
  }
}
