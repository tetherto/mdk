'use strict'

const fs = require('fs')
const path = require('path')
const { parseArgs } = require('util')

class BaseMock {
  static TYPES = []
  static defaultPort = 8000
  static useControlAgent = true
  static dir = __dirname
  static extraCliOptions = {}

  constructor (ctx = {}) {
    this.ctx = {
      host: '127.0.0.1',
      delay: 0,
      error: false,
      startTime: Date.now(),
      ...ctx,
      port: ctx.port != null ? ctx.port : this.constructor.defaultPort
    }
    this.ctx.type = this._resolveType()
    this.state = null
    this._loaded = null
    this._stateCleanup = null
    this.transport = null
  }

  createTransport () {
    throw new Error('ERR_ABSTRACT: createTransport() must be implemented by a transport/category mock')
  }

  // One opts object serves both the mock and the plugin under `mdk run`, so
  // the type may arrive as the mock's bare model (`pm180`), the plugin's legacy
  // device tag (`powermeter-satec-pm180`) or as `model`. Absent, the state
  // loader's default.js stands in.
  _resolveType () {
    const types = (this.constructor.TYPES || []).map((t) => String(t).toLowerCase())
    const raw = String(this.ctx.type || this.ctx.model || '').toLowerCase()
    if (!raw || types.includes(raw)) return raw
    const tail = raw.split('-').pop()
    return types.includes(tail) ? tail : raw
  }

  // An absent type is allowed on purpose (it boots on default.js, see
  // _resolveType); only a type outside TYPES is refused.
  _validateType () {
    const types = (this.constructor.TYPES || []).map((t) => String(t).toLowerCase())
    if (!types.length || !this.ctx.type) return
    if (!types.includes(this.ctx.type)) {
      throw new Error('ERR_UNSUPPORTED')
    }
  }

  _loadState () {
    const dir = path.join(this.constructor.dir, 'initial_states')
    const candidates = [String(this.ctx.type || '').toLowerCase(), 'default'].filter(Boolean)
    const found = candidates.find((name) => fs.existsSync(path.join(dir, `${name}.js`)))
    if (!found) throw new Error('ERR_INVALID_STATE')
    this._loaded = require(path.join(dir, found))(this.ctx)
    this.state = this._loaded.state !== undefined ? this._loaded.state : this._loaded
    this._stateCleanup = typeof this._loaded.cleanup === 'function' ? this._loaded.cleanup : null
  }

  start () {
    this._validateType()
    this._loadState()
    this.transport = this.createTransport()
    this.transport.listen(this.ctx.host, this.ctx.port)
    return this.handle()
  }

  handle () {
    return {
      state: this.state,
      host: this.ctx.host,
      port: this.ctx.port,
      app: this.transport.server || null,
      server: this.transport.server || this.transport.client || null,
      cleanup: this._stateCleanup || (() => this.state),
      ready: this.transport.ready || Promise.resolve(),
      start: () => { if (!this.transport.listening) this.transport.listen(this.ctx.host, this.ctx.port) },
      stop: () => { if (this.transport.listening) this.transport.close() },
      reset: () => (this._stateCleanup ? this._stateCleanup() : this.state),
      exit: () => this.transport.close()
    }
  }

  static create (opts = {}) {
    return new this(opts).start()
  }

  static expose (leafModule) {
    if (leafModule && require.main === leafModule) this.runCli()
    return {
      createServer: (opts) => this.create(opts),
      types: this.TYPES,
      defaultPassword: this.extraCliOptions?.password?.default
    }
  }

  static runCli () {
    const argv = this.parseCli()
    const things = argv.bulk ? JSON.parse(fs.readFileSync(argv.bulk)) : [argv]
    if (this.useControlAgent) {
      const MockControlAgent = require('./mock-control-agent')
      const agent = new MockControlAgent({ thgs: things, port: argv.mockControlPort })
      agent.init((thing) => this.create(thing))
    } else {
      for (const thing of things) this.create(thing)
    }
  }

  static cliOptions () {
    return {
      port: { alias: 'p', type: 'number', default: this.defaultPort },
      host: { alias: 'h', type: 'string', default: '127.0.0.1' },
      type: { type: 'string', description: 'device model/type' },
      mockControlPort: { type: 'number', description: 'mock-control HTTP API port' },
      delay: { type: 'number', default: 0 },
      bulk: { type: 'string', description: 'JSON file describing multiple device specs' },
      error: { type: 'boolean', default: false, description: 'inject error responses' },
      ...this.extraCliOptions
    }
  }

  // The option spec parseCli reads: a narrower one than yargs. A key or value
  // outside it (yargs' choices, array, count, coerce, demandOption, a
  // multi-character alias) is refused when the mock starts, not ignored.
  static validateCliOptions (declared) {
    const KEYS = new Set(['type', 'alias', 'default', 'description'])
    const TYPES = new Set(['string', 'number', 'boolean'])
    for (const [name, def] of Object.entries(declared)) {
      const where = `ERR_MOCK_CLI_OPTION: option "${name}"`
      if (name === 'help') throw new Error(`${where} is reserved for --help`)
      if (!def || typeof def !== 'object') throw new Error(`${where} needs a spec object`)
      const extra = Object.keys(def).filter((key) => !KEYS.has(key))
      if (extra.length) throw new Error(`${where}: ${extra.join(', ')} not supported (use ${[...KEYS].join(', ')})`)
      if (!TYPES.has(def.type)) throw new Error(`${where}: type must be string, number or boolean`)
      if (def.alias !== undefined && !(typeof def.alias === 'string' && def.alias.length === 1)) {
        throw new Error(`${where}: alias must be a single character`)
      }
    }
  }

  // node:util parseArgs, not a CLI library: a worker installed on its own
  // (`npm install -w <worker>`, as `mdk onboard` does) brings only what its
  // package.json lists, so the mock's CLI must need nothing beyond Node.
  static parseCli (args = process.argv.slice(2)) {
    const declared = this.cliOptions()
    this.validateCliOptions(declared)
    const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
    const camel = (name) => name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())
    const isValue = (arg) => arg !== undefined && (!arg.startsWith('-') || /^-\d/.test(arg))

    // One pass that gives parseArgs only forms it reads the way yargs did:
    // - `--mock-control-port` names `mockControlPort`
    // - a boolean's explicit value: `--error false` / `--error=false` is `--no-error`
    // - an undeclared option keeps its value: `--powerW 17000` (what
    //   scripts/run-mocks.js passes for `powerW=17000`) is `--powerW=17000`,
    //   since mocks read options no extraCliOptions declares (ctx.powerW)
    // - a declared option's value is always attached with `=`, and one given no
    //   value is recorded here: parseArgs would take the next flag as its value
    //   (`--delay --type x` as delay '--type')
    // - `--help` only where a flag stands: a value is consumed before it is seen
    // - a short alias (`-p 5000`, `-p5000`, `-p=5000`) is its long option, so a
    //   bare `-h` cannot take the next flag as its value either
    const byAlias = new Map(Object.entries(declared).filter(([, def]) => def.alias).map(([name, def]) => [def.alias, name]))
    const normalized = []
    const bare = new Set()
    let help = false
    for (let i = 0; i < args.length; i++) {
      let arg = args[i]
      const short = /^-([A-Za-z])(?:=?(.+))?$/s.exec(arg)
      if (short && byAlias.has(short[1])) {
        arg = `--${byAlias.get(short[1])}${short[2] !== undefined ? `=${short[2]}` : ''}`
      }
      const m = /^--(no-)?([A-Za-z0-9][A-Za-z0-9-]*)(?:=(.*))?$/s.exec(arg)
      if (!m) { normalized.push(arg); continue }
      const [, no, rawName, inline] = m
      if (rawName === 'help' && !no && inline === undefined) { help = true; continue }
      const name = declared[rawName] ? rawName : camel(rawName)
      const def = declared[name]
      let value = inline
      if (def?.type === 'boolean' && !no) {
        if (value === undefined && /^(true|false)$/.test(args[i + 1] ?? '')) value = args[++i]
        normalized.push(value === 'false' ? `--no-${name}` : `--${name}`)
        continue
      }
      if (no) { normalized.push(`--no-${name}`); continue }
      if (value === undefined && isValue(args[i + 1])) value = args[++i]
      if (value !== undefined) normalized.push(`--${name}=${value}`)
      else if (def) bare.add(name)
      else normalized.push(`--${name}`)
    }

    const options = {}
    for (const [name, def] of Object.entries(declared)) {
      options[name] = { type: def.type === 'boolean' ? 'boolean' : 'string' }
    }
    if (help) {
      process.stdout.write(this.cliHelp(declared))
      process.exit(0)
    }
    // Not strict: a bare `--type` (what `npm run mock` passes with no type)
    // means "no type", and an unknown flag is ignored, as under yargs.
    const { values, positionals } = parseArgs({ args: normalized, options, strict: false, allowPositionals: true, allowNegative: true })
    if (positionals.length) throw new Error(`ERR_MOCK_CLI_POSITIONAL: unexpected argument(s) ${positionals.join(' ')}; pass flags, e.g. --port 10883`)

    const argv = { ...values }
    for (const name of bare) if (argv[name] === undefined) argv[name] = true
    // Undeclared options, as yargs read them: numbers and booleans by their
    // look. An ID-like value stays a string, as under yargs: one with a leading
    // zero (`--serial 000123`) or an integer too long to hold exactly.
    for (const [name, v] of Object.entries(argv)) {
      if (declared[name] || typeof v !== 'string') continue
      if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) && Number.isSafeInteger(Math.trunc(Number(v)))) argv[name] = Number(v)
      else if (v === 'true' || v === 'false') argv[name] = v === 'true'
    }
    for (const [name, def] of Object.entries(declared)) {
      let v = argv[name]
      if (v === undefined) {
        if (def.default === undefined) continue
        v = def.default
      } else if (def.type === 'number') {
        // Checked before converting: Number(true) is 1 and Number('') is 0, so
        // a bare `--port` or `--port=` would quietly pick port 1 or a random one.
        if (typeof v !== 'string' || v.trim() === '' || !Number.isFinite(Number(v))) {
          const got = v === true ? 'no value' : v.trim() === '' ? 'an empty value' : v
          throw new Error(`ERR_MOCK_CLI_NUMBER: --${name} needs a number, got ${got}`)
        }
        v = Number(v)
      } else if (def.type === 'string' && v === true) {
        v = def.default !== undefined ? def.default : ''
      }
      // Under every name yargs gave it: the option, its kebab-case form and its alias.
      argv[name] = v
      if (kebab(name) !== name) argv[kebab(name)] = v
      if (def.alias) argv[def.alias] = v
    }
    return argv
  }

  static cliHelp (declared = this.cliOptions()) {
    const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
    const lines = Object.entries(declared).map(([name, def]) => {
      const flag = `${def.alias && def.alias.length === 1 ? `-${def.alias}, ` : '    '}--${kebab(name)}`
      const extra = [def.description, def.default !== undefined ? `default: ${JSON.stringify(def.default)}` : ''].filter(Boolean).join('; ')
      return `  ${flag.padEnd(30)} [${def.type}] ${extra}`
    })
    return `Usage: node mock/server.js [options]\n\nOptions:\n${lines.join('\n')}\n`
  }
}

module.exports = BaseMock
