import test from 'node:test'
import assert from 'node:assert/strict'

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { checkRepoLinks, listInputs, mapProse, slug } from '../docs/scripts/lib/repo-links.mjs'

// Every fixture is a map of tracked path -> content. `markdown` is derived
// from it, so a fixture never has to list the same file twice.
function run (files, { tracked = [], ...rest } = {}) {
  const markdown = Object.keys(files).filter((f) => f.endsWith('.md'))
  return checkRepoLinks({
    markdown,
    tracked: [...Object.keys(files), ...tracked],
    read: (f) => {
      if (!(f in files)) throw new Error(`fixture has no ${f}`)
      return files[f]
    },
    ...rest
  })
}

const PUBLIC = 'https://github.com/tetherto/mdk/blob/main/'

test('slug follows GitHub heading ids: code, emphasis and punctuation stripped, spaces to hyphens', () => {
  assert.equal(slug('Contract validation'), 'contract-validation')
  assert.equal(slug('`mdk-contract.json` (v1)'), 'mdk-contractjson-v1')
  assert.equal(slug('**Bold** and _italic_ and [a link](x.md)'), 'bold-and-italic-and-a-link')
  assert.equal(slug('`SFW_UNKNOWN_HOST_ACTION` and snake_case'), 'sfw_unknown_host_action-and-snake_case')
})

test('a relative anchor that resolves passes; one that does not fails in the file -> target shape', () => {
  const r = run({
    'docs/a.md': '# A\n\n[ok](./b.md#section-two) [bad](./b.md#nope) [self](#a) [self-bad](#missing)',
    'docs/b.md': '# B\n\n## Section two\n'
  })
  assert.deepEqual(r.failures, ['docs/a.md -> ./b.md#nope', 'docs/a.md -> #missing'])
  assert.deepEqual(r.warnings, [])
})

test('duplicate headings get GitHub suffixes, and explicit <a name> anchors count', () => {
  const r = run({
    'docs/a.md': '[one](./b.md#step) [two](./b.md#step-1) [named](./b.md#custom)',
    'docs/b.md': '## Step\n\n## Step\n\n<a name="custom"></a>\n'
  })
  assert.deepEqual(r.failures, [])
})

test('links and routing comments inside fenced code blocks are ignored on both sides', () => {
  const r = run({
    'docs/a.md': [
      '```markdown',
      '[example](./b.md#not-real)',
      '[slug]: ./b.md',
      `<!-- docs@tether.io: slug → ${PUBLIC}does/not/exist.md -->`,
      '```',
      '[real](./b.md#real)'
    ].join('\n'),
    'docs/b.md': '```\n## Not real\n```\n\n## Real\n'
  })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.warnings, [])
})

test('a routing comment whose fragment the target lacks fails; one whose path is untracked fails', () => {
  const r = run({
    'docs/g.md': [
      `[a]: ../backend/README.md#gone\n<!-- docs@tether.io: a → ${PUBLIC}backend/README.md#gone -->`,
      `[b]: ../backend/missing.md\n<!-- docs@tether.io: b → ${PUBLIC}backend/missing.md -->`
    ].join('\n'),
    'backend/README.md': '# Backend\n'
  })
  assert.deepEqual(r.failures, [
    'docs/g.md -> ../backend/README.md#gone',
    'docs/g.md -> ../backend/missing.md',
    'docs/g.md -> backend/README.md#gone (routing comment, line 2)',
    'docs/g.md -> backend/missing.md (routing comment, line 4)'
  ])
})

test('a routing comment may point at a non-Markdown file or a bare directory, blob or tree; a fragment on source is left alone', () => {
  const r = run({
    'docs/g.md': [
      `[lic]: ../LICENSE\n<!-- docs@tether.io: lic → ${PUBLIC}LICENSE -->`,
      '[dir]: ../backend/tests/published/\n<!-- docs@tether.io: dir → https://github.com/tetherto/mdk/tree/main/backend/tests/published -->',
      `[dir2]: ../backend/tests/published/\n<!-- docs@tether.io: dir2 → ${PUBLIC}backend/tests/published/ -->`,
      `[js]: ../backend/core/kernel/index.js\n<!-- docs@tether.io: js → ${PUBLIC}backend/core/kernel/index.js#L12 -->`
    ].join('\n'),
    LICENSE: 'Apache',
    'backend/core/kernel/index.js': '',
    'backend/tests/published/data.json': '{}'
  })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.warnings, [])
  assert.equal(r.routingComments, 4)
})

test('a directory target with a fragment resolves through its README; a bare directory cannot carry one', () => {
  const r = run({
    'docs/g.md': [
      '[site]: ../examples/site/README.md#prerequisites\n<!-- docs@tether.io: site → https://github.com/tetherto/mdk/tree/main/examples/site#prerequisites -->',
      '[bare]: ../examples/bare/\n<!-- docs@tether.io: bare → https://github.com/tetherto/mdk/tree/main/examples/bare#setup -->'
    ].join('\n'),
    'examples/site/README.md': '## Prerequisites\n',
    'examples/bare/index.js': ''
  })
  assert.deepEqual(r.failures, ['docs/g.md -> examples/bare#setup (routing comment, line 4)'])
  assert.deepEqual(r.warnings, [])
})

test('a comment that routes a slug somewhere other than its definition is a warning without the " -> " shape', () => {
  const r = run({
    'docs/guides/w.md': `[writes]: ../concepts/control-plane.md#approval-gated-writes\n<!-- docs@tether.io: writes → ${PUBLIC}backend/core/kernel/README.md#actionmanager -->`,
    'docs/concepts/control-plane.md': '## Approval-gated writes\n',
    'backend/core/kernel/README.md': '## ActionManager\n'
  })
  assert.deepEqual(r.failures, [])
  assert.equal(r.warnings.length, 1)
  assert.match(r.warnings[0], /^docs\/guides\/w\.md:2: writes routes to backend\/core\/kernel\/README\.md, definition resolves to docs\/concepts\/control-plane\.md$/)
  assert.ok(!r.warnings[0].includes(' -> '), 'warnings must not look like broken rows to the nightly grep')
})

test('the definition is found past intervening comment lines, and a full-URL definition is not compared', () => {
  const r = run({
    'docs/g.md': [
      '[two]: ../backend/README.md',
      '<!-- mdk-monorepo: temp -->',
      `<!-- docs@tether.io: two → ${PUBLIC}backend/README.md -->`,
      '[ext]: https://github.com/tetherto/mdk/blob/main/backend/README.md',
      `<!-- docs@tether.io: ext → ${PUBLIC}backend/README.md -->`
    ].join('\n'),
    'backend/README.md': '# Backend\n'
  })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.warnings, [])
})

test('comments that route to another repository are not routing comments for this tree', () => {
  const r = run({
    'docs/g.md': '[demo]: https://github.com/tetherto/mdk-app-demo\n<!-- docs@tether.io: demo → https://github.com/tetherto/mdk-app-demo/blob/main/README.md -->'
  })
  assert.deepEqual(r.failures, [])
  assert.equal(r.routingComments, 0)
})

test('a comment that names this repository but does not parse as a routing comment fails instead of being skipped', () => {
  const r = run({
    'docs/g.md': [
      `[a]: ../backend/README.md\n<!-- docs@tether.io: a -> ${PUBLIC}backend/missing.md -->`,
      `[two words]: ../backend/README.md\n<!-- docs@tether.io: two words → ${PUBLIC}backend/missing.md -->`
    ].join('\n'),
    'backend/README.md': '# Backend\n'
  })
  assert.deepEqual(r.failures, [
    `docs/g.md -> <!-- docs@tether.io: a -> ${PUBLIC}backend/missing.md --> (malformed routing comment, line 2)`,
    `docs/g.md -> <!-- docs@tether.io: two words → ${PUBLIC}backend/missing.md --> (malformed routing comment, line 4)`
  ])
  assert.equal(r.routingComments, 2)
})

test('a site-path routing comment resolves through the target page\'s docs@tether_slug, fragment included', () => {
  const r = run({
    'docs/concepts/about.md': [
      '---',
      'docs@tether_slug: concepts/',
      '---',
      '[licensing]: ../../LICENSE',
      '<!-- docs@tether.io: licensing → support/community/contributing#licensing -->',
      '[contrib]: ../../CONTRIBUTING.md',
      '<!-- docs@tether.io: contrib → support/community/contributing#pull-requests -->',
      '[self]: ./about.md',
      '<!-- docs@tether.io: self → concepts/ -->',
      '<!-- docs@tether.io: external link — preserve URL -->'
    ].join('\n'),
    'CONTRIBUTING.md': '---\ntitle: Contributing\ndocs@tether_slug: support/community/contributing\n---\n\n## Pull requests\n'
  }, { tracked: ['LICENSE'] })
  assert.deepEqual(r.failures, [
    'docs/concepts/about.md -> support/community/contributing#licensing (site routing comment, line 5)'
  ])
  assert.deepEqual(r.siteOnly, [])
})

test('a slug ending in /index publishes at its folder\'s path', () => {
  const r = run({
    'docs/arch.md': '---\ndocs@tether_slug: concepts/architecture/index\n---\n## The stack\n',
    'docs/a.md': '[s]: ./arch.md\n<!-- docs@tether.io: s → concepts/architecture#the-stack -->\n[n]: ./arch.md\n<!-- docs@tether.io: n → concepts/architecture#nope -->'
  })
  assert.deepEqual(r.failures, ['docs/a.md -> concepts/architecture#nope (site routing comment, line 4)'])
  assert.deepEqual(r.siteOnly, [])
})

test('a site page\'s anchors include those of a page published under its path, which the docs site includes into it', () => {
  const r = run({
    'docs/bench.md': '---\ndocs@tether_slug: guides/bench\n---\n## Run\n\n[r]: ../README.md\n<!-- docs@tether.io: r → guides/bench#quickstart -->\n[n]: ../README.md\n<!-- docs@tether.io: n → guides/bench#nope -->',
    'README.md': '---\ndocs@tether_slug: guides/bench/readme\n---\n## Quickstart\n'
  })
  assert.deepEqual(r.failures, ['docs/bench.md -> guides/bench#nope (site routing comment, line 9)'])
})

test('a site routing comment that does not parse fails as malformed; other port signals and routes elsewhere pass', () => {
  const r = run({
    'docs/a.md': [
      '[x]: ./a.md', '<!-- docs@tether.io: x -> guides/deployment#nope -->',
      '[y]: ./a.md', '<!-- docs@tether.io: two words → guides/deployment -->',
      '[z]: ./a.md', '<!-- docs@tether.io: no parity link -->',
      '[e]: https://example.com', '<!-- docs@tether.io: external link — preserve URL -->',
      '[d]: https://github.com/tetherto/mdk-app-demo', '<!-- docs@tether.io: d → https://github.com/tetherto/mdk-app-demo/blob/main/README.md -->'
    ].join('\n')
  })
  assert.deepEqual(r.failures, [
    'docs/a.md -> <!-- docs@tether.io: x -> guides/deployment#nope --> (malformed site routing comment, line 2)',
    'docs/a.md -> <!-- docs@tether.io: two words → guides/deployment --> (malformed site routing comment, line 4)'
  ])
  assert.deepEqual(r.siteOnly, [])
})

test('the docs@tether.io key is read in any case, as the port reads it, in every form', () => {
  const r = run({
    'docs/a.md': [
      '[x]: ./a.md', '<!-- Docs@Tether.io: x → guides/x -->',
      '[y]: ./a.md', `<!-- Docs@Tether.io: y → ${PUBLIC}nope.md -->`,
      '[z]: ./a.md', '<!-- DOCS@TETHER.IO: z -> guides/x -->'
    ].join('\n')
  })
  assert.deepEqual(r.failures, [
    'docs/a.md -> nope.md (routing comment, line 4)',
    'docs/a.md -> <!-- DOCS@TETHER.IO: z -> guides/x --> (malformed site routing comment, line 6)'
  ])
  assert.deepEqual(r.siteOnly, ['guides/x'])
})

test('a routing comment shown in inline code is a sample, of either form', () => {
  const r = run({
    'docs/a.md': `Write \`<!-- docs@tether.io: x → ../guide.md -->\` or \`<!-- docs@tether.io: y → ${PUBLIC}nope.md -->\` under it.`
  })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.siteOnly, [])
  assert.equal(r.routingComments, 0)
})

test('a repository path in a site routing comment fails rather than being listed as the docs site\'s', () => {
  const r = run({
    'docs/a.md': '[x]: ./b.md\n<!-- docs@tether.io: x → ../guides/a -->\n[y]: ./b.md\n<!-- docs@tether.io: y → concepts/about.md#h -->',
    'docs/b.md': '# B\n'
  })
  assert.deepEqual(r.failures, [
    'docs/a.md -> ../guides/a (site routing comment, line 2; a repository path, not a site path)',
    'docs/a.md -> concepts/about.md#h (site routing comment, line 4; a repository path, not a site path)'
  ])
  assert.deepEqual(r.siteOnly, [])
})

test('only a slug in the frontmatter counts: a sample in the body does not register a page', () => {
  const r = run({
    'docs/a.md': '---\ntitle: A\n---\n\n```yaml\ndocs@tether_slug: sample/x\n```\n\n---\n[x]: ./a.md\n<!-- docs@tether.io: x → sample/x -->'
  })
  assert.deepEqual(r.siteOnly, ['sample/x'])
})

test('two pages with the same slug fail, since the site publishes only one of them', () => {
  const r = run({
    'docs/a.md': '---\ndocs@tether_slug: guides/x/\n---\n',
    'docs/b.md': '---\ndocs@tether_slug: guides/x\n---\n'
  })
  assert.deepEqual(r.failures, ['docs/b.md -> guides/x (docs@tether_slug, also docs/a.md)'])
})

test('a site path no page here carries is listed once in siteOnly, never failed: the docs site may own it', () => {
  const r = run({
    'docs/a.md': '[x]: ./b.md\n<!-- docs@tether.io: x → reference/ui#hooks -->\n[y]: ./b.md\n<!-- docs@tether.io: y → reference/ui -->',
    'docs/b.md': '# B\n'
  })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.siteOnly, ['reference/ui'])
})

test('a ref containing a slash fails with a hint naming the path it was probably meant to be', () => {
  const r = run({
    'docs/g.md': '[b]: ../backend/README.md\n<!-- docs@tether.io: b → https://github.com/tetherto/mdk/blob/release/0.14.0/backend/README.md -->',
    'backend/README.md': '# Backend\n'
  })
  assert.deepEqual(r.failures, [
    'docs/g.md -> 0.14.0/backend/README.md (routing comment, line 2; ref "release" assumed, and backend/README.md exists — refs containing "/" are not supported)'
  ])
})

test('a comment binds to the definition above it as the port does; a label differing only in case is silent', () => {
  const r = run({
    'docs/g.md': `[D]: ../docs/other.md\n<!-- docs@tether.io: d → ${PUBLIC}backend/README.md -->`,
    'docs/other.md': '# Other\n',
    'backend/README.md': '# Backend\n'
  })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.warnings, ['docs/g.md:2: d routes to backend/README.md, definition resolves to docs/other.md'])
})

test('a label that names a different slug from the definition above it is a warning', () => {
  const r = run({
    'docs/g.md': `[kernel]: ../backend/README.md\n<!-- docs@tether.io: gateway → ${PUBLIC}backend/README.md -->`,
    'backend/README.md': '# Backend\n'
  })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.warnings, ['docs/g.md:2: comment labelled gateway sits under [kernel], which the port binds it to'])
})

test('a routing comment with no link definition above it fails, since the port drops it', () => {
  const r = run({
    'docs/g.md': `Some prose.\n<!-- docs@tether.io: lost → ${PUBLIC}backend/README.md -->`,
    'backend/README.md': '# Backend\n'
  })
  assert.deepEqual(r.failures, ['docs/g.md -> backend/README.md (routing comment, line 2; no link definition above it)'])
})

// Links into this tree from files that are not Markdown (a contract's $schema, a JSDoc link). The
// release bump pins them to a tag that does not exist yet, so they are resolved here, offline.
function runLinked (files, linked) {
  return checkRepoLinks({
    markdown: Object.keys(files).filter((f) => f.endsWith('.md')),
    tracked: Object.keys(files),
    linked,
    read: (f) => files[f]
  })
}

test('a repository link in a non-Markdown file resolves against the tree, for blob, tree and raw URLs on any ref', () => {
  const r = runLinked({
    'backend/w/mdk-contract.json': '{\n  "$schema": "https://raw.githubusercontent.com/tetherto/mdk/v0.14.0/backend/core/schema.json",\n  "x": 1\n}\n',
    'ui/hook.ts': ' * [auth](https://github.com/tetherto/mdk/blob/main/backend/README.md#auth-plugin)\n * [dir](https://github.com/tetherto/mdk/tree/v0.14.0/backend/).\n',
    'backend/core/schema.json': '{}',
    'backend/README.md': '# Backend\n\n## Auth plugin\n'
  }, ['backend/w/mdk-contract.json', 'ui/hook.ts'])
  assert.deepEqual(r.failures, [])
  assert.equal(r.repoLinks, 3)
})

test('a repository link in a non-Markdown file fails on a missing path or a missing heading, with its line', () => {
  const r = runLinked({
    'backend/w/mdk-contract.json': '{\n  "$schema": "https://raw.githubusercontent.com/tetherto/mdk/main/backend/core/gone.json"\n}\n',
    'ui/hook.ts': '// x\n * [auth](https://github.com/tetherto/mdk/blob/v0.14.0/backend/README.md#nope)\n',
    'backend/README.md': '# Backend\n'
  }, ['backend/w/mdk-contract.json', 'ui/hook.ts'])
  assert.deepEqual(r.failures, [
    'backend/w/mdk-contract.json -> backend/core/gone.json (repository link, line 2)',
    'ui/hook.ts -> backend/README.md#nope (repository link, line 2)'
  ])
})

test('links to other repositories and release pages are not repository links', () => {
  const r = runLinked({
    'a.ts': 'https://github.com/tetherto/mdk-docs/blob/main/x.md https://github.com/tetherto/mdk/releases/tag/v0.14.0'
  }, ['a.ts'])
  assert.deepEqual(r.failures, [])
  assert.equal(r.repoLinks, 0)
})

// Relative links: the tree is the reference, so a folder is as valid a target as a file.

test('a relative link resolves to a tracked file, a folder with or without a README, or fails', () => {
  const r = run({
    'docs/a.md': [
      '[file](./b.md) [asset](../LICENSE) [folder](../backend/core/) [bare](../backend/tests) ![img](img/x.png)',
      '[gone](./gone.md) [gone-dir](../backend/nope/) [out](../../outside.md)',
      '<a href="./b.md">ok</a> <img src="./missing.png">',
      '[ref]: ../backend/gone.js'
    ].join('\n'),
    'docs/b.md': '# B\n',
    'docs/img/x.png': '',
    LICENSE: '',
    'backend/core/README.md': '# Core\n',
    'backend/tests/data.json': '{}'
  })
  assert.deepEqual(r.failures, [
    'docs/a.md -> ./gone.md',
    'docs/a.md -> ../backend/nope/',
    'docs/a.md -> ../../outside.md',
    'docs/a.md -> ../backend/gone.js',
    'docs/a.md -> ./missing.png'
  ])
})

test('a fragment on a folder link resolves through its README; query strings, mailto and build output are not paths', () => {
  const r = run({
    'docs/a.md': '[ok](../backend/core/#setup) [bad](../backend/core/#nope) [q](./b.md?plain=1) [m](mailto:a@b.c) [line](../x.js#L3) [built](../ui/dist/registry.json)',
    'docs/b.md': '# B\n',
    'x.js': '',
    'backend/core/README.md': '## Setup\n'
  })
  assert.deepEqual(r.failures, ['docs/a.md -> ../backend/core/#nope'])
})

test('a link shown in inline code is a sample, not a link', () => {
  const r = run({ 'docs/a.md': 'Write `[text](./nope.md)` or `https://github.com/tetherto/mdk/blob/main/nope.md`.' })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.external, [])
})

test('a repository URL in Markdown prose resolves against the tree like any other', () => {
  const r = run({
    'docs/a.md': `[ok](${PUBLIC}backend/README.md) [raw](${PUBLIC}backend/README.md?plain=1#backend) [bad](${PUBLIC}backend/gone.md) [%](${PUBLIC}backend/100%.md)`,
    'backend/README.md': '# Backend\n'
  })
  assert.deepEqual(r.failures, [
    'docs/a.md -> backend/gone.md (repository link, line 1)',
    'docs/a.md -> backend/100%.md (repository link, line 1)'
  ])
  assert.equal(r.repoLinks, 4)
  assert.deepEqual(r.external, [])
})

test('with a version, a ref other than main or that release tag fails, except in changelogs', () => {
  const stale = 'https://github.com/tetherto/mdk/blob/v0.13.0/backend/README.md'
  const r = run({
    'docs/g.md': [
      `[a]: ../backend/README.md\n<!-- docs@tether.io: a → ${stale} -->`,
      `[b]: ../backend/README.md\n<!-- docs@tether.io: b → ${PUBLIC}backend/README.md -->`,
      `[c]: ../backend/README.md\n<!-- docs@tether.io: c → ${stale.replace('0.13.0', '0.14.0')} -->`
    ].join('\n'),
    'CHANGELOG.md': `[old](${stale})`,
    'docs/reference/changelog-archive/2026-archive.md': `[old](${stale})`,
    'a.ts': `// ${stale}`,
    'backend/README.md': '# Backend\n'
  }, { version: '0.14.0', linked: ['a.ts'] })
  assert.deepEqual(r.failures, [
    'docs/g.md -> backend/README.md (routing comment, line 2; ref "v0.13.0", expected main or v0.14.0)',
    'a.ts -> backend/README.md (repository link, line 1; ref "v0.13.0", expected main or v0.14.0)'
  ])
})

// Comments are text someone reads: their relative links resolve from the source file.
test('a relative link in a comment resolves from its file; code is not read', () => {
  const r = run({
    'backend/core/plugin.js': [
      '/**',
      ' * [loader](./lib/loader.js) and [guide](../../docs/a.md#setup)',
      ' * [gone](./lib/gone.js) and [bad](../../docs/a.md#nope)',
      ' */',
      "const s = '[not a link](./nope.js)' // [line comment](./nope2.js)",
      '/* [plain block](./nope3.js) */',
      "const u = 'https://example.com/[x](./nope4.js)'"
    ].join('\n'),
    'backend/core/lib/loader.js': '',
    'docs/a.md': '## Setup\n'
  }, { source: ['backend/core/plugin.js'] })
  assert.deepEqual(r.failures, [
    'backend/core/plugin.js -> ./lib/gone.js (comment, line 3)',
    'backend/core/plugin.js -> ../../docs/a.md#nope (comment, line 3)',
    'backend/core/plugin.js -> ./nope2.js (comment, line 5)',
    'backend/core/plugin.js -> ./nope3.js (comment, line 6)'
  ])
})

test('a comment link in a published package must stay inside it; the failure names a pinned URL that passes the check', () => {
  const files = {
    'ui/pkg/src/hook.ts': [
      '/**',
      ' * [readme](../README.md) and [sibling](./util.ts)',
      ' * [line](../../../docs/guide.md?plain=1#L3)',
      ' */'
    ].join('\n'),
    'ui/pkg/src/util.ts': '',
    'ui/pkg/README.md': '# Pkg\n',
    'docs/guide.md': '# Guide\n'
  }
  const opts = { source: ['ui/pkg/src/hook.ts'], packages: [{ dir: 'ui/pkg', name: '@x/pkg' }], version: '1.2.3' }
  const [failure, ...rest] = run(files, opts).failures
  const suggested = 'https://github.com/tetherto/mdk/blob/v1.2.3/docs/guide.md?plain=1#L3'
  assert.deepEqual([failure, ...rest], ['ui/pkg/src/hook.ts -> ../../../docs/guide.md?plain=1#L3 (comment, line 3): ' +
    `outside the published package @x/pkg, so dead once installed; use ${suggested}`])
  const pinned = { ...files, 'ui/pkg/src/hook.ts': `// [line](${suggested})` }
  assert.deepEqual(run(pinned, { ...opts, linked: ['ui/pkg/src/hook.ts'] }).failures, [], 'the suggestion passes the check')
})

test('listInputs reads packages from tracked manifests: root, private when truthy as npm reads it, nameless skipped', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'repo-links-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const manifests = {
    'package.json': { name: '@x/root', private: true },
    'ui/pub/package.json': { name: '@x/pub' },
    'ui/priv/package.json': { name: '@x/priv', private: true },
    'ui/stringly/package.json': { name: '@x/stringly', private: 'true' },
    'ui/nameless/package.json': { version: '1.0.0' }
  }
  for (const [f, json] of Object.entries(manifests)) {
    mkdirSync(path.join(dir, path.dirname(f)), { recursive: true })
    writeFileSync(path.join(dir, f), JSON.stringify(json))
  }
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', '.'], { cwd: dir })
  assert.deepEqual(listInputs(dir).packages.sort((a, b) => a.dir.localeCompare(b.dir)), [
    { dir: '', name: '@x/root', private: true },
    { dir: 'ui/priv', name: '@x/priv', private: true },
    { dir: 'ui/pub', name: '@x/pub', private: false },
    { dir: 'ui/stringly', name: '@x/stringly', private: true }
  ])
})

test('on the real tree, the CLI is a published package and its template manifests are not packages', () => {
  const { packages } = listInputs(fileURLToPath(new URL('..', import.meta.url)))
  assert.ok(packages.some((p) => p.dir === 'packages/cli' && !p.private))
  assert.deepEqual(packages.filter((p) => p.dir.startsWith('packages/cli/templates/')), [])
})

test('no package escape from a private package, a private or published root, or a file under no package', () => {
  const files = {
    'ui/private/src/a.ts': '// [guide](../../../docs/guide.md)',
    'ui/pkg/fixtures/app/a.ts': '// [guide](../../../../docs/guide.md)',
    'src/a.ts': '// [guide](../docs/guide.md)',
    'docs/guide.md': '# Guide\n'
  }
  const source = Object.keys(files).filter((f) => f.endsWith('.ts'))
  const packages = [
    { dir: 'ui/pkg', name: '@x/pkg' },
    { dir: 'ui/private', name: '@x/private', private: true },
    { dir: 'ui/pkg/fixtures/app', name: 'app', private: true }
  ]
  for (const root of [[], [{ dir: '', name: '@x/root' }], [{ dir: '', name: '@x/root', private: true }]]) {
    assert.deepEqual(run(files, { source, packages: [...packages, ...root] }).failures, [])
  }
})

test('the nearest package wins: a link inside a nested package that stays in it passes, one leaving it fails', () => {
  const files = {
    'ui/outer/inner/src/a.ts': '// [own](../README.md) [outer](../../README.md)',
    'ui/outer/inner/README.md': '# Inner\n',
    'ui/outer/README.md': '# Outer\n'
  }
  const packages = [{ dir: 'ui/outer', name: '@x/outer' }, { dir: 'ui/outer/inner', name: '@x/inner' }]
  const r = run(files, { source: ['ui/outer/inner/src/a.ts'], packages })
  assert.deepEqual(r.failures.map((f) => f.split(':')[0]), ['ui/outer/inner/src/a.ts -> ../../README.md (comment, line 1)'])
  assert.match(r.failures[0], /@x\/inner/)
})

test('a dead comment link fails once, as unresolved, not also as a package escape', () => {
  const r = run({ 'ui/pkg/src/a.ts': '// [gone](../../../docs/gone.md)' },
    { source: ['ui/pkg/src/a.ts'], packages: [{ dir: 'ui/pkg', name: '@x/pkg' }] })
  assert.deepEqual(r.failures, ['ui/pkg/src/a.ts -> ../../../docs/gone.md (comment, line 1)'])
})

// What is left for the network: every other http(s) URL a reader can follow, with where it sits.
test('external URLs come from Markdown prose and source comments, each with file and line', () => {
  const r = run({
    'docs/a.md': [
      '[x](https://example.com/a#frag) and <https://example.org/b>, bare https://example.net/c.',
      'Open http://localhost:3000/ or http://10.0.0.4:3000 or https://…/x: samples, never fetched.',
      '```',
      'curl https://fenced.example/',
      '```',
      'Run `curl https://inline.example/`. <!-- https://comment.example/ --> <!-- TODO: later',
      'https://multiline-comment.example/ -->',
      '[ref]: https://example.com/ref "title"',
      `[repo](${PUBLIC}backend/README.md) [tag](https://github.com/tetherto/mdk/releases/tag/v0.14.0)`
    ].join('\n'),
    'ui/hook.ts': [
      '/**',
      ' * See https://example.com/hook and https://$' + '{host}/x and https://api.<region>.example/.',
      ' */',
      "fetch('https://code.example/') // from https://line.example/docs",
      '/* https://block.example/ */'
    ].join('\n'),
    'backend/README.md': '# Backend\n'
  }, { source: ['ui/hook.ts'] })
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.external, [
    { url: 'https://example.com/a#frag', file: 'docs/a.md', line: 1 },
    { url: 'https://example.org/b', file: 'docs/a.md', line: 1 },
    { url: 'https://example.net/c', file: 'docs/a.md', line: 1 },
    { url: 'https://example.com/ref', file: 'docs/a.md', line: 8 },
    { url: 'https://github.com/tetherto/mdk/releases/tag/v0.14.0', file: 'docs/a.md', line: 9 },
    { url: 'https://example.com/hook', file: 'ui/hook.ts', line: 2 },
    { url: 'https://line.example/docs', file: 'ui/hook.ts', line: 4 },
    { url: 'https://block.example/', file: 'ui/hook.ts', line: 5 }
  ])
})

test('a routing comment to another repository is fetched; a comment opener or a double-backtick span shown as code hides nothing after it', () => {
  const r = run({
    'docs/a.md': [
      '[demo]: https://github.com/tetherto/mdk-app-demo',
      '<!-- docs@tether.io: demo → https://github.com/tetherto/mdk-app-demo/blob/main/README.md -->',
      'Write `<!--` to open a comment. [after](./nope.md) https://after.example/',
      'Use ``a`b`` then [x](./nope2.md).'
    ].join('\n')
  })
  assert.deepEqual(r.failures, ['docs/a.md -> ./nope.md', 'docs/a.md -> ./nope2.md'])
  assert.deepEqual(r.external.map((e) => `${e.line} ${e.url}`), [
    '1 https://github.com/tetherto/mdk-app-demo',
    '2 https://github.com/tetherto/mdk-app-demo/blob/main/README.md',
    '3 https://after.example/'
  ])
})

test('a fence closes only on its own character at its own length, so a nested fence hides nothing after the block', () => {
  const r = run({
    'docs/a.md': ['````md', '```', '[in](./sample.md)', '````', '[after](./nope.md)', '```', '~~~', '[in](./sample.md)', '```', '[after2](./nope2.md)'].join('\n')
  })
  assert.deepEqual(r.failures, ['docs/a.md -> ./nope.md', 'docs/a.md -> ./nope2.md'])
})

test('mapProse reaches prose and comments, never fenced code or a code span', () => {
  const text = ['a `a` a <!-- a -->', '```', 'a', '```', 'a ``a`a`` a'].join('\n')
  assert.equal(mapProse(text, (part) => part.replaceAll('a', 'B')), ['B `a` B <!-- B -->', '```', 'a', '```', 'B ``a`a`` B'].join('\n'))
})

test('a link pinned to a tag that exists resolves against that tag\'s tree, not the working tree', () => {
  const at = { 'v0.14.0': ['docs/a.md', 'docs/b.md'], 'v0.12.0': ['docs/a.md', 'backend/old.js'] }
  const r = run({
    'docs/a.md': [
      '[new](https://github.com/tetherto/mdk/blob/v0.14.0/docs/new.md)',
      '[kept](https://github.com/tetherto/mdk/blob/v0.14.0/docs/b.md#b)',
      '[new]: ./new.md',
      '<!-- docs@tether.io: new → https://github.com/tetherto/mdk/blob/v0.14.0/docs/new.md -->'
    ].join('\n'),
    'docs/b.md': '# B\n',
    'docs/new.md': '# New\n',
    'CHANGELOG.md': '[gone](https://github.com/tetherto/mdk/blob/v0.12.0/backend/old.js) [never](https://github.com/tetherto/mdk/blob/v0.12.0/backend/never.js)'
  }, { version: '0.14.0', treeOf: (ref) => at[ref] ?? null })
  assert.deepEqual(r.failures, [
    'docs/a.md -> docs/new.md (repository link, line 1; not in the tree at v0.14.0, link to main until the next release)',
    'docs/a.md -> docs/new.md (routing comment, line 4; not in the tree at v0.14.0, link to main until the next release)',
    'CHANGELOG.md -> backend/never.js (repository link, line 1; not in the tree at v0.12.0)'
  ])
})

test('a tag that does not exist yet falls back to the working tree', () => {
  const r = run({
    'docs/a.md': '[new](https://github.com/tetherto/mdk/blob/v0.14.0/docs/new.md)',
    'docs/new.md': '# New\n'
  }, { version: '0.14.0', treeOf: () => null })
  assert.deepEqual(r.failures, [])
})

test('a line anchor on a Markdown file is valid with ?plain=1 and a heading id without it', () => {
  const r = run({
    'docs/a.md': `[ok](${PUBLIC}docs/b.md?plain=1#L3) [range](./b.md?plain=1#L1-L2) [bad](./b.md#L3)`,
    'docs/b.md': '# B\n'
  })
  assert.deepEqual(r.failures, ['docs/a.md -> ./b.md#L3'])
})

test('slug keeps an underscore that is literal inside a code span', () => {
  assert.equal(slug('Use `_id` field'), 'use-_id-field')
  assert.equal(slug('`__init__` and _emphasis_'), '__init__-and-emphasis')
})

test('a URL that runs into an HTML tag is a link; one that runs into a placeholder is a sample', () => {
  const r = run({
    'docs/a.md': `| ${PUBLIC}docs/gone.md<br>next |\n<td>https://real.example.com/path</td>\nhttps://api.example.com/<id> https://<host>/x`
  })
  assert.deepEqual(r.failures, ['docs/a.md -> docs/gone.md (repository link, line 1)'])
  assert.deepEqual(r.external.map((e) => e.url), ['https://real.example.com/path'])
})

test('an angle-bracket destination may hold a space', () => {
  const r = run({
    'docs/a.md': '[x](<./my file.md>) [y](<./no file.md>)\n\n[z]: <./my file.md>',
    'docs/my file.md': '# M\n'
  })
  assert.deepEqual(r.failures, ['docs/a.md -> ./no file.md'])
})

test('a /* inside a string, a glob or a URL does not open a block comment', () => {
  const r = run({}, {
    source: ['src/a.js'],
    tracked: ['src/a.js'],
    read: () => [
      "const glob = 'lib/*.js'",
      '// see https://api.example.com/*',
      "const api = 'https://internal.example.com/v1'",
      'call() /* https://block.example.com/doc',
      '   https://more.example.com/doc */',
      "const after = 'https://after.example.com/'"
    ].join('\n')
  })
  assert.deepEqual(r.external.map((e) => e.url), ['https://api.example.com/', 'https://block.example.com/doc', 'https://more.example.com/doc'])
})
