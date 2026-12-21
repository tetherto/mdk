// Static checks for the mdk-deployment Skill: everything it tells an agent to run or read must exist in this repo.
// A renamed CLI command, a removed flag, a moved docs page or a renamed sibling Skill fails here, not in an agent run.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS_DIR = path.join(PKG_DIR, 'src', 'skills')
const SKILL_DIR = path.join(SKILLS_DIR, 'mdk-deployment')
const CLI_SRC = path.resolve(PKG_DIR, '..', 'cli', 'src')
const PREFLIGHT = path.join(SKILL_DIR, 'scripts', 'preflight.mjs')
const inside = (target, dir) => {
  const abs = path.resolve(target)
  const raw = path.resolve(dir)
  const real = fs.realpathSync(dir)
  return abs.startsWith(raw + path.sep) || abs.startsWith(real + path.sep)
}

function walk (dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])
}

const mdFiles = walk(SKILL_DIR).filter((f) => f.endsWith('.md'))
const read = (f) => fs.readFileSync(f, 'utf8')
const rel = (f) => path.relative(SKILL_DIR, f)

const flagsIn = (source) => new Set([...source.matchAll(/\.option\('(?:(-[a-zA-Z]), )?(--[a-z-]+)/g)].flatMap((m) => m.slice(1).filter(Boolean)))

/**
 * The CLI's command tree, read from its source so no build is needed: a map from each command path (`run`, `remove app`)
 * to the flags that command registers. A subcommand whose name is a variable (`add.command(kind)`) is the path `add *`.
 * Also the global flags every command accepts, and the `mdk run` targets.
 */
function cliTree () {
  const tree = new Map()
  const files = walk(path.join(CLI_SRC, 'commands')).filter((f) => f.endsWith('.ts') && !f.includes('.test.'))
  for (const source of files.map(read)) {
    const calls = [...source.matchAll(/(\w+)\s*\.command\((?:'([a-z-]+)'|\w+)\)/g)]
    const vars = new Map([['program', '']])
    // Two passes, so a helper defined above `const add = program.command('add')` still finds its parent.
    for (let pass = 0; pass < 2; pass++) {
      calls.forEach((m, i) => {
        if (!vars.has(m[1])) return
        const name = [vars.get(m[1]), m[2] ?? '*'].filter(Boolean).join(' ')
        const declared = /const (\w+) =\s*$/.exec(source.slice(0, m.index))
        if (declared) vars.set(declared[1], name)
        tree.set(name, flagsIn(source.slice(m.index, calls[i + 1]?.index)))
      })
    }
  }
  const globals = new Set([...flagsIn(read(path.join(CLI_SRC, 'program.ts'))), '--help', '-h', '--version', '-V'])
  const targets = /const TARGETS: RunTarget\[\] = \[([^\]]+)\]/.exec(read(path.join(CLI_SRC, 'commands', 'run.ts')))
  return { tree, globals, targets: new Set([...targets[1].matchAll(/'([a-z]+)'/g)].map((t) => t[1])) }
}

/** What is wrong with one `mdk …` line: a command path the CLI lacks, or a flag that command does not take. */
function checkLine ({ tree, globals, targets }, line) {
  const problems = []
  const hasChildren = (p) => [...tree.keys()].some((k) => k.startsWith(p ? `${p} ` : ''))
  let node = ''
  const args = []
  for (const token of line.split(/\s+/).slice(1)) {
    if (token.startsWith('-')) {
      const flag = token.split('=')[0]
      if (!globals.has(flag) && !tree.get(node)?.has(flag)) problems.push(`flag ${flag} is not an option of "mdk ${node}"`)
      continue
    }
    if (args.length || !hasChildren(node)) {
      args.push(token)
      continue
    }
    if (!/^[a-z][a-z-]*$/.test(token)) break // A placeholder such as `<command>`: nothing more to check.
    const next = [node, token].filter(Boolean).join(' ')
    const wildcard = [node, '*'].filter(Boolean).join(' ')
    if (tree.has(next)) node = next
    else if (tree.has(wildcard)) node = wildcard
    else {
      problems.push(`"mdk ${next}" is not a command`)
      break
    }
  }
  if (node === 'run' && /^[a-z]+$/.test(args[0] ?? '') && !targets.has(args[0])) problems.push(`"${args[0]}" is not an mdk run target`)
  return problems
}

/** Every `mdk …` command line the Skill shows, from inline code spans and fenced blocks. */
function mdkCommands (body) {
  const spans = [...body.matchAll(/`([^`\n]+)`/g)].map((m) => m[1])
  const fenced = [...body.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].flatMap((m) => m[1].split('\n'))
  return [...spans, ...fenced].map((s) => s.trim()).filter((s) => /^mdk\s/.test(s))
}

/** GitHub's heading anchor: lowercase, punctuation dropped, spaces to hyphens. */
function anchor (heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
}

function anchorsOf (file) {
  return new Set(read(file).split('\n').filter((l) => /^#{1,6}\s/.test(l)).map((l) => anchor(l.replace(/^#+\s/, ''))))
}

describe('mdk-deployment Skill', () => {
  const skillMd = read(path.join(SKILL_DIR, 'SKILL.md'))

  it('declares the suite, version stamp and supported CLI range', () => {
    const front = /^---\n([\s\S]*?)\n---/.exec(skillMd)[1]
    assert.match(front, /^name: mdk-deployment$/m)
    assert.match(front, /^\s+suite: mdk-developer-skill$/m)
    assert.match(front, /^\s+mdk_version: "\{\{MDK_VERSION\}\}"$/m)
    assert.match(front, /^\s+mdk_cli_range: ">=\d+\.\d+\.\d+"$/m)
  })

  it('names only mdk commands, and flags of the command they follow', () => {
    const cli = cliTree()
    const anyFlag = new Set([...cli.globals, ...[...cli.tree.values()].flatMap((f) => [...f])])
    const problems = []
    for (const file of mdFiles) {
      for (const line of mdkCommands(read(file))) {
        for (const p of checkLine(cli, line)) problems.push(`${rel(file)}: \`${line}\`: ${p}`)
      }
      for (const m of read(file).matchAll(/`(--[a-z-]+)`/g)) {
        if (!anyFlag.has(m[1])) problems.push(`${rel(file)}: unknown flag \`${m[1]}\``)
      }
    }
    assert.deepEqual(problems, [])
  })

  it('catches a wrong command path or a flag on the wrong command', () => {
    const cli = cliTree()
    for (const ok of ['mdk run worker rig --detach', 'mdk status --wait 60 -o json', 'mdk add app ./x --accept-permissions',
      'mdk remove app ops --dir .', 'mdk skill add --client claude', 'mdk rbac init', 'mdk <command> --help']) {
      assert.deepEqual(checkLine(cli, ok), [], ok)
    }
    for (const bad of ['mdk remove worker rig', 'mdk status --detach', 'mdk stop --allow-write', 'mdk app run',
      'mdk run miner', 'mdk add app ./x --client claude']) {
      assert.notDeepEqual(checkLine(cli, bad), [], bad)
    }
  })

  it('links only files and headings that exist', () => {
    const problems = []
    for (const file of mdFiles) {
      for (const m of read(file).matchAll(/\]\((?!https?:|mailto:)([^)\s]*)\)/g)) {
        const [target, hash] = m[1].split('#')
        const dest = target ? path.resolve(path.dirname(file), target) : file
        if (!fs.existsSync(dest)) {
          problems.push(`${rel(file)}: missing ${m[1]}`)
          continue
        }
        if (hash && dest.endsWith('.md') && !anchorsOf(dest).has(hash)) problems.push(`${rel(file)}: no heading #${hash} in ${target || 'itself'}`)
      }
    }
    assert.deepEqual(problems, [])
  })

  it('hands off only to Skills in the suite', () => {
    const named = new Set([...skillMd.matchAll(/`(mdk(?:-[a-z]+)*)`/g)].map((m) => m[1]))
    const missing = [...named].filter((n) => !fs.existsSync(path.join(SKILLS_DIR, n, 'SKILL.md')))
    assert.deepEqual(missing, [])
    assert.ok(named.size >= 10, `expected the hand-off table, found ${[...named].join(', ')}`)
  })

  it('ships no eval material', () => {
    const evalFiles = walk(SKILL_DIR).filter((f) => /(^|\/)(eval|scenarios\.json|run-eval\.mjs)(\/|$)/.test(rel(f)))
    assert.deepEqual(evalFiles, [])
  })
})

describe('mdk-deployment preflight', () => {
  const run = (dir) => {
    const r = spawnSync(process.execPath, [PREFLIGHT, '--dir', dir, '--offline'], { encoding: 'utf8' })
    return { status: r.status, report: JSON.parse(r.stdout) }
  }

  it('reports the toolchain as JSON and exits by its required checks', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-preflight-'))
    try {
      const { status, report } = run(dir)
      const names = report.checks.map((c) => c.name)
      for (const name of ['node', 'npm', 'git', 'pm2', 'mdk']) assert.ok(names.includes(name), `missing check ${name}`)
      assert.equal(status, report.ok ? 0 : 1)
      assert.equal(report.ok, report.checks.every((c) => c.ok || !c.required))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reads the Gateway port from mdk.yaml and reports it in use', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-preflight-'))
    const server = net.createServer().listen(0, '127.0.0.1')
    await new Promise((resolve) => server.once('listening', resolve))
    const { port } = server.address()
    try {
      fs.writeFileSync(path.join(dir, 'mdk.yaml'),
        `apiVersion: mdk/v1\nkind: Stack\nmetadata:\n  name: t\nspec:\n  kernel:\n    port: 1\n  gateway:\n    # the port\n    port: ${port}\n`)
      const busy = run(dir).report.checks.find((c) => c.name.startsWith('port'))
      assert.equal(busy.name, `port ${port} (Gateway)`)
      assert.equal(busy.found, 'in use')
      await new Promise((resolve) => server.close(resolve))
      assert.equal(run(dir).report.checks.find((c) => c.name.startsWith('port')).found, 'free')
    } finally {
      if (server.listening) server.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reads spec.gateway.port, not a port nested in its config or a gateway under an App', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-preflight-'))
    const head = 'apiVersion: mdk/v1\nkind: Stack\nmetadata:\n  name: t\nspec:\n'
    const layouts = {
      'config before port': '  gateway:\n    config:\n      upstream:\n        port: 6379\n    port: 41234\n',
      'flow mapping': '  gateway: { config: { port: 6379 }, port: 41234 }\n',
      'quoted port': '  gateway:\n    port: "41234"\n',
      'App config first': '  apps:\n    - name: a\n      config:\n        gateway:\n          port: 6379\n  gateway:\n    port: 41234\n'
    }
    try {
      for (const [layout, body] of Object.entries(layouts)) {
        fs.writeFileSync(path.join(dir, 'mdk.yaml'), head + body)
        const check = run(dir).report.checks.find((c) => c.name.startsWith('port'))
        assert.equal(check?.name, 'port 41234 (Gateway)', layout)
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('exits 2 with the usage when --dir has no value', () => {
    const r = spawnSync(process.execPath, [PREFLIGHT, '--offline', '--dir'], { encoding: 'utf8' })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /usage: node preflight\.mjs/)
  })

  it('checks Node against the installed CLI engines, and passes a range form it cannot read', () => {
    const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-preflight-prefix-'))
    const env = { ...process.env, npm_config_prefix: prefix }
    const root = spawnSync('npm', ['root', '-g'], { encoding: 'utf8', env, shell: process.platform === 'win32' }).stdout.trim()
    assert.ok(inside(root, prefix), `expected ${root} inside ${prefix}`)
    const cli = path.join(root, '@tetherto', 'mdk-cli')
    fs.mkdirSync(cli, { recursive: true })
    const nodeCheck = (engines) => {
      fs.writeFileSync(path.join(cli, 'package.json'), JSON.stringify({ name: '@tetherto/mdk-cli', engines }))
      const r = spawnSync(process.execPath, [PREFLIGHT, '--dir', prefix, '--offline'], { encoding: 'utf8', env })
      return JSON.parse(r.stdout).checks.find((c) => c.name === 'node')
    }
    try {
      assert.equal(nodeCheck({ node: '>=999' }).ok, false)
      assert.equal(nodeCheck({ node: '>=1 <999' }).ok, true)
      assert.equal(nodeCheck({ node: '^999 || >=999' }).ok, true)
    } finally {
      fs.rmSync(prefix, { recursive: true, force: true })
    }
  })

  it('finds PM2 without running it, since any pm2 command starts its daemon', { skip: process.platform === 'win32' }, () => {
    const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-preflight-pm2-'))
    const pkg = path.join(prefix, 'lib', 'node_modules', 'pm2')
    const marker = path.join(prefix, 'pm2-ran')
    try {
      fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true })
      fs.mkdirSync(path.join(prefix, 'bin'))
      fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'pm2', version: '5.4.3' }))
      fs.writeFileSync(path.join(pkg, 'bin', 'pm2'), `#!/bin/sh\ntouch '${marker}'\necho 5.4.3\n`, { mode: 0o755 })
      fs.symlinkSync(path.join(pkg, 'bin', 'pm2'), path.join(prefix, 'bin', 'pm2'))
      const env = { ...process.env, PATH: `${path.join(prefix, 'bin')}${path.delimiter}${process.env.PATH}` }
      const r = spawnSync(process.execPath, [PREFLIGHT, '--dir', prefix, '--offline'], { encoding: 'utf8', env })
      assert.equal(JSON.parse(r.stdout).checks.find((c) => c.name === 'pm2').found, '5.4.3')
      assert.equal(fs.existsSync(marker), false, 'preflight ran pm2')
    } finally {
      fs.rmSync(prefix, { recursive: true, force: true })
    }
  })

  it('runs probes in --dir and falls back to nearest existing ancestor when --dir does not exist yet', { skip: process.platform === 'win32' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-preflight-dir-'))
    const prefix = path.join(dir, 'prefix')
    const binDir = path.join(dir, 'bin')
    const cwdLog = path.join(dir, 'probe-cwd.txt')
    try {
      fs.mkdirSync(prefix, { recursive: true })
      fs.mkdirSync(binDir, { recursive: true })
      fs.writeFileSync(path.join(binDir, 'git'), `#!/bin/sh\npwd >> '${cwdLog}'\necho "git version 2.40.0"\n`, { mode: 0o755 })
      const env = { ...process.env, npm_config_prefix: prefix, PATH: `${binDir}${path.delimiter}${process.env.PATH}` }
      const r1 = spawnSync(process.execPath, [PREFLIGHT, '--dir', dir, '--offline'], { cwd: os.tmpdir(), encoding: 'utf8', env })
      assert.ok(r1.status === 0 || r1.status === 1, r1.stderr)
      const missingDir = path.join(dir, 'not-created-yet', 'nested')
      const r2 = spawnSync(process.execPath, [PREFLIGHT, '--dir', missingDir, '--offline'], { cwd: os.tmpdir(), encoding: 'utf8', env })
      assert.ok(r2.status === 0 || r2.status === 1, r2.stderr)
      const recorded = fs.readFileSync(cwdLog, 'utf8').trim().split('\n')
      assert.equal(recorded.length, 2)
      assert.deepEqual(recorded.map((p) => fs.realpathSync(p)), [fs.realpathSync(dir), fs.realpathSync(dir)])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('parses and agrees with the real CLI engines.node and engines.npm ranges', () => {
    const cliPkg = JSON.parse(read(path.resolve(PKG_DIR, '..', 'cli', 'package.json')))
    for (const [key, range] of Object.entries(cliPkg.engines)) {
      const tokens = range.split(/\s+/).filter(Boolean)
      assert.ok(tokens.length > 0 && tokens.every((c) => /^(?:[<>]=?|=)?v?\d+(?:\.\d+){0,2}$/.test(c)),
        `packages/cli/package.json engines.${key} (${range}) uses a form preflight.mjs cannot parse`)
    }
    const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'mdk-preflight-cli-engines-'))
    const env = { ...process.env, npm_config_prefix: prefix }
    const root = spawnSync('npm', ['root', '-g'], { encoding: 'utf8', env, shell: process.platform === 'win32' }).stdout.trim()
    assert.ok(inside(root, prefix), `expected ${root} inside ${prefix}`)
    const cli = path.join(root, '@tetherto', 'mdk-cli')
    fs.mkdirSync(cli, { recursive: true })
    const runWithEngines = (engines) => {
      fs.writeFileSync(path.join(cli, 'package.json'), JSON.stringify({ name: '@tetherto/mdk-cli', engines }))
      return JSON.parse(spawnSync(process.execPath, [PREFLIGHT, '--dir', prefix, '--offline'], { encoding: 'utf8', env }).stdout)
    }
    try {
      const real = runWithEngines(cliPkg.engines)
      assert.equal(real.checks.find((c) => c.name === 'node').wanted, cliPkg.engines.node)
      assert.equal(real.checks.find((c) => c.name === 'npm').wanted, cliPkg.engines.npm)
      assert.equal(runWithEngines({ node: cliPkg.engines.node, npm: '>=999' }).checks.find((c) => c.name === 'npm').ok, false)
    } finally {
      fs.rmSync(prefix, { recursive: true, force: true })
    }
  })
})
