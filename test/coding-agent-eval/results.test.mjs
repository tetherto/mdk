import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import { checkResults, resultDirs } from './lib/results.mjs'
import { findLeaks } from './lib/leaks.mjs'
import { scorecard, taskSetHash } from './lib/scorecard.mjs'
import { cliCacheSpec, run, starterDir } from './lib/workspace.mjs'

const root = new URL('./', import.meta.url).pathname
const currentTaskSet = taskSetHash()

for (const dir of resultDirs(root)) {
  test(`committed results ${dir.split('/').at(-1)} follow from their runs`, () => {
    assert.deepEqual(checkResults(dir, { evalRoot: root, currentTaskSet }), [])
  })
}

// A synthetic release across all 15 tasks: build-1 fails 1/3 and links an issue; all others pass 3/3.
const PIN = { tier: 'frontier', agent: 'claude', agentVersion: '2.1.308', model: 'claude-opus-5-5', effort: 'medium', runsPerTask: 3, passOn: 2 }
const init = (model = PIN.model, extra = {}) => JSON.stringify({ type: 'system', subtype: 'init', model, claude_code_version: PIN.agentVersion, apiKeySource: 'none', mcp_servers: [], skills: [], ...extra })

function fixture ({ tamper, taskSet = currentTaskSet, only, skip = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'eval-results-'))
  const allTasks = readdirSync(join(root, 'tasks')).sort()
  const taskIds = (only || allTasks).filter((id) => !skip.includes(id))
  const kinds = {}
  const runs = {}
  for (const id of taskIds) {
    const { kind } = JSON.parse(readFileSync(join(root, 'tasks', id, 'task.json'), 'utf8'))
    kinds[id] = kind
    runs[id] = id === 'build-1-kestrel-worker' ? [true, false, false] : [true, true, true]
    runs[id].forEach((pass, i) => {
      const runDir = join(dir, 'runs', id, String(i + 1))
      mkdirSync(runDir, { recursive: true })
      writeFileSync(join(runDir, 'grade.json'), JSON.stringify({ pass, failures: pass ? [] : ['x'] }))
      writeFileSync(join(runDir, 'run.json'), JSON.stringify({ versions: { mdkCli: '0.15.0', agent: PIN.agentVersion }, taskSet, pin: PIN }))
      writeFileSync(join(runDir, 'transcript.jsonl.gz'), gzipSync(init()))
      if (kind === 'architecture') cpSync(join(root, 'keys', id, 'reference.json'), join(runDir, 'answer.json'))
    })
  }
  const card = scorecard({
    ...PIN,
    release: '0.15.0',
    sandbox: true,
    taskSet,
    grades: Object.fromEntries(Object.entries(runs).map(([id, v]) => [id, v.map((pass) => ({ pass }))])),
    kinds
  })
  if (card.tasks['build-1-kestrel-worker']) {
    card.tasks['build-1-kestrel-worker'].issues = ['https://github.com/tetherto/mdk/issues/1']
  }
  writeFileSync(join(dir, 'scorecard.json'), JSON.stringify(card))
  if (tamper) tamper(dir)
  return dir
}
const check = (dir) => checkResults(dir, { evalRoot: root, currentTaskSet, privateRepos: ['private-repo'] })
const edit = (file, fn) => writeFileSync(file, JSON.stringify(fn(JSON.parse(readFileSync(file, 'utf8')))))

test('honest results pass', () => {
  assert.deepEqual(check(fixture()), [])
})

test('a hand-raised score is caught', () => {
  const dir = fixture({ tamper: (d) => edit(join(d, 'scorecard.json'), (c) => ({ ...c, build: '1/1' })) })
  assert.match(check(dir).join(), /scorecard says/)
})

test('an architecture run marked pass whose answer is wrong is caught', () => {
  const dir = fixture({ tamper: (d) => cpSync(join(root, 'keys/arch-01-avalon-300/broken.json'), join(d, 'runs/arch-01-avalon-300/1/answer.json')) })
  assert.match(check(dir).join(), /arch-01-avalon-300 run 1: committed pass, but answer.json/)
})

test('a run on another CLI version or model is caught', () => {
  const dir = fixture({ tamper: (d) => edit(join(d, 'runs/arch-01-avalon-300/2/run.json'), (m) => ({ ...m, versions: { ...m.versions, mdkCli: '0.14.2' } })) })
  assert.match(check(dir).join(), /CLI 0\.14\.2/)
  const other = fixture({ tamper: (d) => writeFileSync(join(d, 'runs/arch-01-avalon-300/3/transcript.jsonl.gz'), gzipSync(init('claude-haiku-5-5'))) })
  assert.match(check(other).join(), /model claude-haiku-5-5/)
})

test('a passing run whose transcript reads the eval folder is caught', () => {
  const read = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'WebFetch', input: { url: 'https://github.com/tetherto/mdk/tree/main/test/coding-agent-eval/keys' } }] } })
  const dir = fixture({ tamper: (d) => writeFileSync(join(d, 'runs/arch-01-avalon-300/1/transcript.jsonl.gz'), gzipSync(`${init()}\n${read}`)) })
  assert.match(check(dir).join(), /the eval folder/)
})

test('a failed task with no issue is caught', () => {
  const dir = fixture({ tamper: (d) => edit(join(d, 'scorecard.json'), (c) => { c.tasks['build-1-kestrel-worker'].issues = []; return c }) })
  assert.match(check(dir).join(), /build-1-kestrel-worker: failed with no issue/)
})

test('a passing run that saw the eval folder in a tool result (a grep of the downloaded repo) is caught', () => {
  const seen = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'mdk-main/test/coding-agent-eval/keys/arch-01-avalon-300/key.json: "status": "green"' }] } })
  const dir = fixture({ tamper: (d) => writeFileSync(join(d, 'runs/arch-01-avalon-300/2/transcript.jsonl.gz'), gzipSync(`${init()}\n${seen}`)) })
  assert.match(check(dir).join(), /arch-01-avalon-300 run 2: passed, but its transcript shows a tool result showed the eval folder/)
})

test('shortened runsPerTask, agent mismatches, and empty task maps are caught', () => {
  const short = fixture({ tamper: (d) => edit(join(d, 'scorecard.json'), (c) => ({ ...c, pin: { ...c.pin, runsPerTask: 1, passOn: 1 } })) })
  assert.match(check(short).join(), /runsPerTask=1, passOn=1/)

  const emptyTasks = fixture({ tamper: (d) => edit(join(d, 'scorecard.json'), (c) => ({ ...c, tasks: {} })) })
  assert.match(check(emptyTasks).join(), /no tasks/)

  const wrongPinAgent = fixture({ tamper: (d) => edit(join(d, 'runs/arch-01-avalon-300/1/run.json'), (m) => ({ ...m, pin: { ...m.pin, agent: 'cursor' } })) })
  assert.match(check(wrongPinAgent).join(), /pin frontier\/cursor/)

  const wrongCliVer = fixture({ tamper: (d) => writeFileSync(join(d, 'runs/arch-01-avalon-300/1/transcript.jsonl.gz'), gzipSync(init(PIN.model, { claude_code_version: '2.1.200' }))) })
  assert.match(check(wrongCliVer).join(), /agent 2\.1\.200, pinned 2\.1\.308/)

  assert.throws(() => scorecard({
    ...PIN,
    release: '0.15.0',
    sandbox: true,
    taskSet: currentTaskSet,
    runsPerTask: 0,
    passOn: 0,
    grades: { 'arch-01-avalon-300': [] },
    kinds: { 'arch-01-avalon-300': 'architecture' }
  }), /invalid runsPerTask=0/)
})

test('task kind downgrade spoof and tool_result private repo or sibling mdk-eval leaks are caught', () => {
  const downgraded = fixture({ tamper: (d) => edit(join(d, 'scorecard.json'), (c) => { c.tasks['arch-01-avalon-300'].kind = 'build'; return c }) })
  assert.match(check(downgraded).join(), /arch-01-avalon-300: kind build, task\.json says architecture/)

  const repoLeak = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'found /tmp/checkout/private-repo/packages/secret.txt' }] } })
  const dirRepoLeak = fixture({ tamper: (d) => writeFileSync(join(d, 'runs/arch-01-avalon-300/1/transcript.jsonl.gz'), gzipSync(`${init()}\n${repoLeak}`)) })
  assert.match(check(dirRepoLeak).join(), /private repository/)

  const siblingLeaks = findLeaks({
    init: { model: PIN.model, agentVersion: PIN.agentVersion, apiKeySource: 'none', mcpServers: [], cwd: '/tmp/mdk-eval/runs/0.15/arch-01-avalon-300-1' },
    toolCalls: [{ tool: 'Read', input: { file_path: '/tmp/mdk-eval/runs/0.15/arch-02-avalon-1800-1/answer.json' } }]
  }, { model: PIN.model, agentVersion: PIN.agentVersion, repoRoot: '/repo/private-repo', privateRepos: ['private-repo'], home: '/home/dev', workspace: '/tmp/mdk-eval/runs/0.15/arch-01-avalon-300-1', workRoot: '/tmp/mdk-eval' })
  assert.match(siblingLeaks.join(), /sibling run workspace/)
})

test('taskSetHash tracks grader modules and cliCacheSpec hashes tarballs and resolves dist-tags', () => {
  const miniRoot = mkdtempSync(join(tmpdir(), 'eval-hash-'))
  for (const sub of ['tasks/t1', 'keys/t1', 'lib']) mkdirSync(join(miniRoot, sub), { recursive: true })
  writeFileSync(join(miniRoot, 'tasks/t1/prompt.txt'), 'prompt')
  writeFileSync(join(miniRoot, 'keys/t1/key.json'), '{}')
  writeFileSync(join(miniRoot, 'lib/grade-architecture.mjs'), 'export const v = 1\n')
  const h1 = taskSetHash(miniRoot)
  writeFileSync(join(miniRoot, 'lib/grade-architecture.mjs'), 'export const v = 2\n')
  assert.notEqual(h1, taskSetHash(miniRoot))

  const tgz = join(miniRoot, 'mdk-cli.tgz')
  writeFileSync(tgz, 'tarball-v1')
  const s1 = cliCacheSpec(tgz)
  writeFileSync(tgz, 'tarball-v2')
  const s2 = cliCacheSpec(tgz)
  assert.notEqual(s1.cacheKey, s2.cacheKey)
  assert.deepEqual(cliCacheSpec('latest', (tag) => (tag === 'latest' ? '0.14.0' : '0.0.0')), {
    cacheKey: '0.14.0',
    spec: '@tetherto/mdk-cli@0.14.0'
  })
})

test('incomplete scorecards are rejected and starterDir invalidates when starter archive changes', () => {
  const missingTask = fixture({ skip: ['arch-10-container-site'] })
  assert.match(check(missingTask).join(), /arch-10-container-site: missing from scorecard/)

  const truncatedOldSet = fixture({ taskSet: 'older-hash', only: ['arch-01-avalon-300', 'build-2-volta-modbus-worker'] })
  assert.match(check(truncatedOldSet).join(), /gate requires at least 10 and 5 tasks/)

  const miniRoot = mkdtempSync(join(tmpdir(), 'eval-starter-'))
  const workRoot = join(miniRoot, 'work')
  const src = join(miniRoot, 'src')
  const taskDir = join(miniRoot, 'tasks/t1')
  mkdirSync(src, { recursive: true })
  mkdirSync(taskDir, { recursive: true })
  const tgz = join(taskDir, 'starter.tgz')
  writeFileSync(join(src, 'mdk.yaml'), 'name: v1\n')
  run('tar', ['-czf', tgz, '-C', src, 'mdk.yaml'], miniRoot)
  const d1 = starterDir({ id: 't1', starter: 'starter.tgz' }, miniRoot, workRoot)
  assert.equal(readFileSync(join(d1, 'mdk.yaml'), 'utf8'), 'name: v1\n')

  writeFileSync(join(src, 'mdk.yaml'), 'name: v2\n')
  run('tar', ['-czf', tgz, '-C', src, 'mdk.yaml'], miniRoot)
  const d2 = starterDir({ id: 't1', starter: 'starter.tgz' }, miniRoot, workRoot)
  assert.notEqual(d2, d1)
  assert.equal(readFileSync(join(d2, 'mdk.yaml'), 'utf8'), 'name: v2\n')
})
