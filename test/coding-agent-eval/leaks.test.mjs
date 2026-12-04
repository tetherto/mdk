import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { findLeaks, privateRepoNames } from './lib/leaks.mjs'

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' })

function repoWithRemotes (remotes) {
  const dir = mkdtempSync(join(tmpdir(), 'eval-remotes-'))
  git(dir, 'init', '-q')
  for (const [name, url] of Object.entries(remotes)) git(dir, 'remote', 'add', name, url)
  return dir
}

const SESSION = { model: 'm', apiKeySource: 'none', mcpServers: [], cwd: '/ws' }
const OPTS = { model: 'm', repoRoot: '/repo', home: '/home/dev', workspace: '/ws' }

test('privateRepoNames reads the origin and upstream repo names, in any URL form', () => {
  const dir = repoWithRemotes({
    origin: 'git@github.com:someone/fork-private.git',
    upstream: 'https://github.com/org/private-repo'
  })
  assert.deepEqual(privateRepoNames(dir), ['fork-private', 'private-repo'])
})

test('privateRepoNames skips the public mdk repo and remotes other than origin and upstream', () => {
  const dir = repoWithRemotes({
    origin: 'git@github.com:someone/fork-private.git',
    upstream: 'https://github.com/org/mdk.git',
    docs: 'git@github.com:org/mdk-docs.git'
  })
  assert.deepEqual(privateRepoNames(dir), ['fork-private'])
})

test('privateRepoNames throws when no remote names a private repo, so the leak check never runs without it', () => {
  assert.throws(() => privateRepoNames(repoWithRemotes({ origin: 'https://github.com/org/mdk.git', docs: 'git@github.com:org/mdk-docs.git' })), /ERR_EVAL_PRIVATE_REPO_UNKNOWN/)
  assert.throws(() => privateRepoNames(repoWithRemotes({})), /ERR_EVAL_PRIVATE_REPO_UNKNOWN/)
})

test('findLeaks refuses to run without private repo names', () => {
  assert.throws(() => findLeaks({ init: SESSION, toolCalls: [] }, OPTS), /ERR_EVAL_PRIVATE_REPO_UNKNOWN/)
  assert.throws(() => findLeaks({ init: SESSION, toolCalls: [] }, { ...OPTS, privateRepos: [] }), /ERR_EVAL_PRIVATE_REPO_UNKNOWN/)
})

test('findLeaks flags a tool call or tool result that names a private repo', () => {
  const log = { init: SESSION, toolCalls: [{ tool: 'Bash', input: { command: 'git clone git@github.com:org/private-repo.git' } }] }
  assert.match(findLeaks(log, { ...OPTS, privateRepos: ['private-repo'] }).join(), /Bash touched the private repository/)

  const transcript = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'see /src/Private-Repo/x' }] } })
  assert.match(findLeaks({ init: SESSION, toolCalls: [] }, { ...OPTS, privateRepos: ['private-repo'], transcript }).join(), /tool result showed the private repository/)

  assert.deepEqual(findLeaks({ init: SESSION, toolCalls: [] }, { ...OPTS, privateRepos: ['private-repo'] }), [])
})
