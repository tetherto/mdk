import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { exposeBuildInfo, readBuildInfo } from './build-info'

const NOW = new Date('2026-11-13T12:38:07.913Z')

const dirs: string[] = []
const tmpApp = (pkg: unknown): string => {
  const dir = mkdtempSync(join(tmpdir(), 'mdk-build-info-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
  return dir
}

/**
 * An app in a fresh one-commit repo on branch `main`, so the git read is tested
 * without the surrounding checkout: a scaffolded dashboard or a source tarball
 * has no history of its own.
 */
const gitApp = (pkg: unknown): string => {
  const dir = tmpApp(pkg)
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  git('init', '--quiet', '--initial-branch=main')
  git('add', 'package.json')
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '-m',
    'init',
  )
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('readBuildInfo', () => {
  it('reads the version, the branch, the commit and the build time', () => {
    const dir = gitApp({ version: '1.2.3' })
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir }).toString().trim()
    expect(readBuildInfo(dir, NOW)).toEqual({
      VITE_APP_VERSION: '1.2.3',
      VITE_GIT_BRANCH: 'main',
      VITE_GIT_COMMIT: head,
      VITE_BUILD_TIME: '2026-11-13T12:38:07.913Z',
    })
  })

  it('leaves out what it cannot read, outside git and without a version', () => {
    const info = readBuildInfo(tmpApp({ name: 'no-version' }), NOW)
    expect(info).toEqual({
      VITE_APP_VERSION: '',
      VITE_GIT_BRANCH: '',
      VITE_GIT_COMMIT: '',
      VITE_BUILD_TIME: '2026-11-13T12:38:07.913Z',
    })
  })
})

describe('exposeBuildInfo', () => {
  it('sets every variable that is not set', () => {
    const env: NodeJS.ProcessEnv = {}
    exposeBuildInfo(tmpApp({ version: '1.2.3' }), { env, now: NOW })
    expect(env.VITE_APP_VERSION).toBe('1.2.3')
    expect(env.VITE_BUILD_TIME).toBe('2026-11-13T12:38:07.913Z')
  })

  it('keeps values the build already passes in', () => {
    const env: NodeJS.ProcessEnv = { VITE_GIT_COMMIT: 'abc1234def', VITE_GIT_BRANCH: 'release' }
    exposeBuildInfo(tmpApp({ version: '1.2.3' }), { env, now: NOW })
    expect(env.VITE_GIT_COMMIT).toBe('abc1234def')
    expect(env.VITE_GIT_BRANCH).toBe('release')
  })

  it("leaves unset what the mode's .env files set, for Vite to load", () => {
    const env: NodeJS.ProcessEnv = {}
    exposeBuildInfo(tmpApp({ version: '1.2.3' }), {
      env,
      fileEnv: { VITE_GIT_COMMIT: 'abc1234def' },
      now: NOW,
    })
    expect(env.VITE_GIT_COMMIT).toBeUndefined()
    expect(env.VITE_APP_VERSION).toBe('1.2.3')
  })
})
