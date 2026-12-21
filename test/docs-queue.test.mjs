import test from 'node:test'
import assert from 'node:assert/strict'

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { assertComplete, firstRelease, formatQueue, formatWorklist, isAncestor, isMajor, mergeLabelled, parseArgs, placeOf, previousTag, queueOf, resolveCommit, verdict } from '../scripts/release/docs-queue.mjs'

const SELF = 'org/private'
const pr = (number, extra = {}) => ({ repo: SELF, number, title: `PR ${number}`, url: `https://example.test/${number}`, labels: ['docs-required'], ...extra })

test('parseArgs reads the version and --ref, and refuses a --ref it cannot use', () => {
  assert.deepEqual(parseArgs(['0.15.0']), { version: '0.15.0', ref: 'HEAD', all: false })
  assert.deepEqual(parseArgs(['--ref', 'upstream/release/0.15.0', '0.15.0']), { version: '0.15.0', ref: 'upstream/release/0.15.0', all: false })
  assert.deepEqual(parseArgs(['--all']), { version: undefined, ref: 'HEAD', all: true }, 'the worklist needs no version')
  assert.throws(() => parseArgs(['0.15.0', '--ref']), /--ref needs a value/)
  assert.throws(() => parseArgs(['0.15.0', '--ref=x']), /--ref=x/)
  assert.throws(() => parseArgs(['0.15']), /not a plain semver/)
})

test('previousTag is the highest plain release tag below the version', () => {
  const tags = ['v0.13.0', 'v0.13.1', 'v0.14.0', 'v0.15.0', 'v1.0.0-rc.1', 'not-a-tag']
  assert.equal(previousTag('0.15.0', tags), 'v0.14.0')
  assert.equal(previousTag('0.14.0', tags), 'v0.13.1')
  assert.equal(previousTag('1.0.0', tags), 'v0.15.0', 'a pre-release tag is not a shipped release')
  assert.equal(previousTag('0.13.0', tags), null)
})

// A fake history: commit "a" is in the previous tag, "b" only on the release tip, "c" only on develop.
const history = { prev: new Set(['a']), tip: new Set(['a', 'b']) }
const ctx = (extra = {}) => ({ tip: 'tip', prev: 'prev', isAncestor: (sha, ref) => history[ref].has(sha), ...extra })

test('queueOf places PRs by git ancestry: in the release tip, and carried when already in the previous tag', () => {
  const { carried, fresh } = queueOf([pr(1, { sha: 'a' }), pr(2, { sha: 'b' }), pr(3, { sha: 'c' })], ctx())
  assert.deepEqual(carried.map((i) => i.number), [1])
  assert.deepEqual(fresh.map((i) => i.number), [2], 'a develop-only PR is the next release\'s debt')
})

test('mergeLabelled keeps one item per PR and records every docs label it carries', () => {
  const merged = mergeLabelled([
    pr(1, { labels: ['docs-required'] }),
    pr(2, { labels: ['docs-review-required'] }),
    pr(1, { labels: ['docs-review-required'] })
  ])
  assert.deepEqual(merged.map((i) => [i.number, i.labels]), [[1, ['docs-required', 'docs-review-required']], [2, ['docs-review-required']]])
})

test('queueOf refuses to run without a previous release tag, rather than never finding a carried item', () => {
  assert.throws(() => queueOf([pr(1, { sha: 'a' })], ctx({ prev: null })), /no previous release tag/)
})

test('queueOf refuses a PR gh returned without a merge commit, rather than dropping it from the queue', () => {
  assert.throws(() => queueOf([pr(1, { sha: 'a' }), pr(5, { sha: undefined })], ctx()), /org\/private#5 has no merge commit from gh/)
})

test('isAncestor answers yes or no from git, and throws on any other git failure', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'docs-queue-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('commit', '-q', '--allow-empty', '-m', 'one')
  const one = git('rev-parse', 'HEAD')
  git('commit', '-q', '--allow-empty', '-m', 'two')
  const two = git('rev-parse', 'HEAD')

  assert.equal(isAncestor(one, two, dir), true)
  assert.equal(isAncestor(two, one, dir), false)
  assert.equal(isAncestor('0'.repeat(40), two, dir), false, 'a commit not in this clone is not in the release')
  assert.throws(() => isAncestor(one, 'no-such-ref', dir))
  assert.equal(resolveCommit('HEAD', dir), two)
  assert.throws(() => resolveCommit('no-such-ref', dir), /not a commit/)
})

test('verdict: a carried item always holds, deferred or not', () => {
  const carried = { carried: [pr(1, { labels: ['docs-required', 'docs-deferred'] })], fresh: [] }
  assert.equal(verdict(carried).ok, false)
  assert.match(verdict(carried).reasons.join(), /#1 .*carried over/)
})

test('verdict: a new item holds until someone adds docs-deferred, which buys its one deferral', () => {
  assert.equal(verdict({ carried: [], fresh: [] }).ok, true)
  assert.match(verdict({ carried: [], fresh: [pr(2)] }).reasons.join(), /#2 .*add docs-deferred/)
  assert.equal(verdict({ carried: [], fresh: [pr(2, { labels: ['docs-review-required', 'docs-deferred'] })] }).ok, true)
})

test('isMajor: x.0.0 and its release candidates, from 1.0.0', () => {
  for (const v of ['1.0.0', '2.0.0', '1.0.0-rc.1', '10.0.0-rc.12']) assert.equal(isMajor(v), true, v)
  for (const v of ['1.1.0', '1.0.1', '1.1.0-rc.1', '0.15.0', '0.0.0']) assert.equal(isMajor(v), false, v)
})

test('verdict: a MAJOR or its release candidate takes no deferral, so a deferred new item holds', () => {
  const deferred = { carried: [], fresh: [pr(2, { labels: ['docs-required', 'docs-deferred'] })] }
  assert.equal(verdict(deferred, { major: false }).ok, true, 'a MINOR or PATCH still takes the deferral')
  const held = verdict(deferred, { major: true })
  assert.equal(held.ok, false)
  assert.match(held.reasons.join(), /#2 .*a MAJOR and its release candidates take no deferral/)
  const plain = verdict({ carried: [], fresh: [pr(3)] }, { major: true })
  assert.equal(plain.ok, false)
  assert.doesNotMatch(plain.reasons.join(), /add docs-deferred/, 'a MAJOR never offers the deferral')
  assert.equal(verdict({ carried: [], fresh: [] }, { major: true }).ok, true)
})

test('formatQueue prints the queue with each PR\'s docs labels, or none', () => {
  assert.equal(formatQueue({ carried: [], fresh: [] }), '- Docs queue: none')
  assert.equal(formatQueue({ carried: [pr(1)], fresh: [pr(2, { labels: ['docs-review-required'] })] }), [
    '- Docs queue:',
    '  - [org/private#1](https://example.test/1) PR 1 (docs-required, carried over)',
    '  - [org/private#2](https://example.test/2) PR 2 (docs-review-required)'
  ].join('\n'))
})

test('assertComplete refuses a list that reached the fetch limit, since gh truncates without warning', () => {
  assert.doesNotThrow(() => assertComplete([1, 2], 3, 'org/private docs-required'))
  assert.throws(() => assertComplete([1, 2, 3], 3, 'org/private docs-required'), /org\/private docs-required: .*limit of 3/)
})

test('firstRelease is the earliest plain release tag that contains the PR, or null', () => {
  assert.equal(firstRelease(['v0.15.0', 'v0.14.0', 'v1.0.0-rc.1', 'v0.13.1']), 'v0.13.1')
  assert.equal(firstRelease(['v1.0.0-rc.1']), null, 'a pre-release is not a release')
  assert.equal(firstRelease([]), null)
})

test('placeOf says where a PR sits: released, unreleased, not in this clone, or no merge commit from gh', () => {
  const tags = { a: ['v0.14.0', 'v0.13.1', 'v1.0.0-rc.1'], b: [] }
  const place = (sha) => placeOf(sha, { inClone: (s) => s in tags, tagsContaining: (s) => tags[s] })
  assert.deepEqual(place('a'), { placement: 'released', release: 'v0.13.1' })
  assert.deepEqual(place('b'), { placement: 'unreleased' })
  assert.deepEqual(place('z'), { placement: 'not-in-clone' })
  assert.deepEqual(place(undefined), { placement: 'no-merge-commit' }, 'fetching cannot place a PR gh gave no merge commit for')
})

test('formatWorklist lists the oldest debt first, with labels and where each PR sits', () => {
  assert.equal(formatWorklist([]), '- Docs worklist: none')
  assert.equal(formatWorklist([
    pr(6, { placement: 'no-merge-commit' }),
    pr(4, { placement: 'not-in-clone' }),
    pr(3, { placement: 'unreleased' }),
    pr(2, { placement: 'released', release: 'v0.14.0', labels: ['docs-review-required'] }),
    pr(5, { placement: 'released', release: 'v0.12.1' }),
    pr(1, { placement: 'released', release: 'v0.12.1' })
  ]), [
    '- Docs worklist:',
    '  - [org/private#1](https://example.test/1) PR 1 (docs-required; shipped in v0.12.1)',
    '  - [org/private#5](https://example.test/5) PR 5 (docs-required; shipped in v0.12.1)',
    '  - [org/private#2](https://example.test/2) PR 2 (docs-review-required; shipped in v0.14.0)',
    '  - [org/private#3](https://example.test/3) PR 3 (docs-required; not released yet)',
    '  - [org/private#4](https://example.test/4) PR 4 (docs-required; merge commit not in this clone: fetch upstream)',
    '  - [org/private#6](https://example.test/6) PR 6 (docs-required; no merge commit from gh)'
  ].join('\n'))
})
