import test from 'node:test'
import assert from 'node:assert/strict'

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { runChecks } from '../scripts/release/check.mjs'
import { pinFile } from '../scripts/release/lib.mjs'

const MAIN_LINK = 'https://github.com/tetherto/mdk/blob/main/docs/a.md\n'

test('runChecks reports unpinned links only for an explicit version, and not once they are pinned', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'release-check-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'root', version: '0.15.0', private: true }, null, 2) + '\n')
  mkdirSync(path.join(dir, 'docs'))
  writeFileSync(path.join(dir, 'docs/a.md'), MAIN_LINK)
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', '.'], { cwd: dir })

  const links = async (version) => (await runChecks({ version, offline: true, cwd: dir })).problems.filter((p) => p.startsWith('links\t'))
  assert.deepEqual(await links(undefined), [], 'without a version main is how a link is written')
  assert.deepEqual(await links('0.15.0'), ['links\tdocs/a.md\trepository links not pinned to v0.15.0; change /main/ or an older tag to /v0.15.0/ ' +
    '(npm run release:bump -- 0.15.0 pins every file)'])
  writeFileSync(path.join(dir, 'docs/a.md'), pinFile('docs/a.md', MAIN_LINK, '0.15.0'))
  assert.deepEqual(await links('0.15.0'), [])
})
