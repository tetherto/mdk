'use strict'

const test = require('brittle')
const path = require('path')
const os = require('os')
const fs = require('fs')
const { loadPlugin } = require('../../lib/plugin-loader')

const FIXTURES_DIR = path.join(os.tmpdir(), 'mdk-app-runtime-plugin-loader-test-' + Date.now())

function writeFixture (dir, files) {
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
  }
}

test('loadPlugin - loads valid plugin', (t) => {
  const dir = path.join(FIXTURES_DIR, 'valid')
  writeFixture(dir, {
    'mdk-plugin.json': {
      name: '@test/mdk-plugin-valid',
      version: '1.0.0',
      description: 'test plugin',
      routes: [
        {
          id: 'test.hello',
          method: 'GET',
          path: '/test/hello',
          handler: './controllers/hello.js',
          auth: false
        }
      ]
    },
    'controllers/hello.js': '\'use strict\'\nmodule.exports = async function () { return { ok: true } }'
  })

  const plugin = loadPlugin(dir)
  t.is(plugin.manifest.name, '@test/mdk-plugin-valid', 'should have manifest name')
  t.is(plugin.routes.length, 1, 'should have one route')
  t.is(plugin.routes[0].id, 'test.hello', 'should have route id')
  t.is(typeof plugin.routes[0]._handler, 'function', 'should have loaded handler')
  t.pass()
})

test('loadPlugin - throws ERR_PLUGIN_MANIFEST_MISSING when no manifest', (t) => {
  const dir = path.join(FIXTURES_DIR, 'no-manifest')
  fs.mkdirSync(dir, { recursive: true })

  try {
    loadPlugin(dir)
    t.fail('should have thrown')
  } catch (err) {
    t.ok(err.message.startsWith('ERR_PLUGIN_MANIFEST_MISSING'), 'should throw ERR_PLUGIN_MANIFEST_MISSING')
  }
  t.pass()
})

test('loadPlugin - throws ERR_PLUGIN_MANIFEST_INVALID when name missing', (t) => {
  const dir = path.join(FIXTURES_DIR, 'invalid-no-name')
  writeFixture(dir, {
    'mdk-plugin.json': {
      version: '1.0.0',
      routes: [{ id: 'x', method: 'GET', path: '/x', handler: './controllers/x.js' }]
    }
  })

  try {
    loadPlugin(dir)
    t.fail('should have thrown')
  } catch (err) {
    t.ok(err.message.includes('ERR_PLUGIN_MANIFEST_INVALID'), 'should throw ERR_PLUGIN_MANIFEST_INVALID')
    t.ok(err.message.includes('"name"'), 'should mention missing field')
  }
  t.pass()
})

test('loadPlugin - throws ERR_PLUGIN_MANIFEST_INVALID when routes empty', (t) => {
  const dir = path.join(FIXTURES_DIR, 'invalid-empty-routes')
  writeFixture(dir, {
    'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes: [] }
  })

  try {
    loadPlugin(dir)
    t.fail('should have thrown')
  } catch (err) {
    t.ok(err.message.includes('ERR_PLUGIN_MANIFEST_INVALID'), 'should throw ERR_PLUGIN_MANIFEST_INVALID')
    t.ok(err.message.includes('"routes"'), 'should mention routes')
  }
  t.pass()
})

test('loadPlugin - throws ERR_PLUGIN_MANIFEST_INVALID for invalid method', (t) => {
  const dir = path.join(FIXTURES_DIR, 'invalid-method')
  writeFixture(dir, {
    'mdk-plugin.json': {
      name: '@test/p',
      version: '1.0.0',
      routes: [{ id: 'x', method: 'INVALID', path: '/x', handler: './controllers/x.js' }]
    }
  })

  try {
    loadPlugin(dir)
    t.fail('should have thrown')
  } catch (err) {
    t.ok(err.message.includes('ERR_PLUGIN_MANIFEST_INVALID'), 'should throw ERR_PLUGIN_MANIFEST_INVALID')
  }
  t.pass()
})

test('loadPlugin - throws ERR_PLUGIN_ROUTE_DUPLICATE_ID', (t) => {
  const dir = path.join(FIXTURES_DIR, 'dup-id')
  writeFixture(dir, {
    'mdk-plugin.json': {
      name: '@test/p',
      version: '1.0.0',
      routes: [
        { id: 'same.id', method: 'GET', path: '/a', handler: './controllers/a.js' },
        { id: 'same.id', method: 'GET', path: '/b', handler: './controllers/b.js' }
      ]
    }
  })

  try {
    loadPlugin(dir)
    t.fail('should have thrown')
  } catch (err) {
    t.ok(err.message.startsWith('ERR_PLUGIN_ROUTE_DUPLICATE_ID'), 'should throw ERR_PLUGIN_ROUTE_DUPLICATE_ID')
  }
  t.pass()
})

test('loadPlugin - throws ERR_PLUGIN_HANDLER_NOT_FOUND when file missing', (t) => {
  const dir = path.join(FIXTURES_DIR, 'missing-handler')
  writeFixture(dir, {
    'mdk-plugin.json': {
      name: '@test/p',
      version: '1.0.0',
      routes: [{ id: 'x', method: 'GET', path: '/x', handler: './controllers/doesnotexist.js' }]
    }
  })

  try {
    loadPlugin(dir)
    t.fail('should have thrown')
  } catch (err) {
    t.ok(err.message.startsWith('ERR_PLUGIN_HANDLER_NOT_FOUND'), 'should throw ERR_PLUGIN_HANDLER_NOT_FOUND')
  }
  t.pass()
})

test('loadPlugin - a handler that exists but cannot load is ERR_PLUGIN_HANDLER_LOAD_FAILED with the real cause', (t) => {
  const cases = [
    ['missing-dep', '\'use strict\'\nrequire(\'not-installed-anywhere\')\nmodule.exports = async () => ({})', /ERR_PLUGIN_HANDLER_LOAD_FAILED: .*route "x" handler "\.\/h\.js": Cannot find module 'not-installed-anywhere'/],
    ['throws-on-load', '\'use strict\'\nthrow new Error(\'boom at load\')', /ERR_PLUGIN_HANDLER_LOAD_FAILED: .*route "x" handler "\.\/h\.js": boom at load/]
  ]
  for (const [name, source, re] of cases) {
    const dir = path.join(FIXTURES_DIR, name)
    writeFixture(dir, { 'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes: [{ id: 'x', method: 'GET', path: '/x', handler: './h.js' }] }, 'h.js': source })
    t.exception(() => loadPlugin(dir), re, name)
  }
})

test('loadPlugin - a route path must start with "/" and a method + path may appear once', (t) => {
  const route = (id, method, p) => ({ id, method, path: p, handler: './h.js' })
  const cases = [
    ['no-slash', [route('a', 'GET', 'api/x')], /ERR_PLUGIN_MANIFEST_INVALID: .*route "a" path "api\/x" must start with "\/"/],
    ['dup-path', [route('a', 'GET', '/x/{id}'), route('b', 'GET', '/x/:id')], /ERR_PLUGIN_ROUTE_DUPLICATE_PATH: .*route "b" repeats GET \/x\/:id/]
  ]
  for (const [name, routes, re] of cases) {
    const dir = path.join(FIXTURES_DIR, name)
    writeFixture(dir, { 'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes }, 'h.js': 'module.exports = async () => ({})' })
    t.exception(() => loadPlugin(dir), re, name)
  }
  const dir = path.join(FIXTURES_DIR, 'same-path-other-method')
  writeFixture(dir, { 'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes: [route('a', 'GET', '/x'), route('b', 'POST', '/x')] }, 'h.js': 'module.exports = async () => ({})' })
  t.is(loadPlugin(dir).routes.length, 2, 'the same path under another method is fine')
})

test('loadPlugin - throws ERR_PLUGIN_HANDLER_NOT_FUNCTION when handler is not a function', (t) => {
  const dir = path.join(FIXTURES_DIR, 'not-a-fn')
  writeFixture(dir, {
    'mdk-plugin.json': {
      name: '@test/p',
      version: '1.0.0',
      routes: [{ id: 'x', method: 'GET', path: '/x', handler: './controllers/notfn.js' }]
    },
    'controllers/notfn.js': '\'use strict\'\nmodule.exports = { notAFunction: true }'
  })

  try {
    loadPlugin(dir)
    t.fail('should have thrown')
  } catch (err) {
    t.ok(err.message.startsWith('ERR_PLUGIN_HANDLER_NOT_FUNCTION'), 'should throw ERR_PLUGIN_HANDLER_NOT_FUNCTION')
  }
  t.pass()
})

test('loadPlugin - http.requestBody maps to a Fastify body schema', (t) => {
  const body = { type: 'object', required: ['action'], properties: { action: { type: 'string' } } }
  const dir = path.join(FIXTURES_DIR, 'request-body')
  writeFixture(dir, {
    'mdk-plugin.json': {
      name: '@test/p',
      version: '1.0.0',
      routes: [
        {
          id: 'test.required',
          handler: './controllers/c.js',
          http: {
            method: 'POST',
            path: '/a/{id}',
            parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
            requestBody: { required: true, content: { 'application/json': { schema: body } } }
          }
        },
        {
          id: 'test.optional',
          handler: './controllers/c.js',
          http: { method: 'POST', path: '/b', requestBody: { content: { 'application/json': { schema: body } } } }
        }
      ]
    },
    'controllers/c.js': '\'use strict\'\nmodule.exports = async function () { return {} }'
  })

  const [required, optional] = loadPlugin(dir).routes
  t.alike(required.schema.body, body, 'a required body is validated as declared')
  t.ok(required.schema.params, 'parameters are still mapped alongside the body')
  t.alike(optional.schema.body, { anyOf: [body, { type: 'null' }] }, 'an optional body may be omitted, but not malformed')
})

test('loadPlugin - rejects a handler outside the plugin dir', (t) => {
  for (const [name, handler] of [['up', '../outside.js'], ['abs', path.join(os.tmpdir(), 'outside.js')], ['nested-up', './controllers/../../outside.js']]) {
    const dir = path.join(FIXTURES_DIR, 'escape-' + name)
    writeFixture(dir, {
      'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes: [{ id: 'r', method: 'GET', path: '/r', handler }] }
    })
    t.exception(() => loadPlugin(dir), /ERR_PLUGIN_HANDLER_OUTSIDE_PLUGIN/, `${handler} is refused`)
  }
})

test('loadPlugin - rejects a handler that a symlink leads outside the plugin dir, and never runs it', (t) => {
  const outsideDir = path.join(FIXTURES_DIR, 'symlink-outside')
  const marker = path.join(outsideDir, 'ran')
  writeFixture(outsideDir, { 'evil.js': `'use strict'\nrequire('fs').writeFileSync(${JSON.stringify(marker)}, '1')\nmodule.exports = async () => ({})` })

  const fileLink = path.join(FIXTURES_DIR, 'symlink-file')
  writeFixture(fileLink, { 'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes: [{ id: 'r', method: 'GET', path: '/r', handler: './c.js' }] } })
  fs.symlinkSync(path.join(outsideDir, 'evil.js'), path.join(fileLink, 'c.js'))
  t.exception(() => loadPlugin(fileLink), /ERR_PLUGIN_HANDLER_OUTSIDE_PLUGIN/, 'a symlinked file pointing outside is refused')

  const dirLink = path.join(FIXTURES_DIR, 'symlink-dir')
  writeFixture(dirLink, { 'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes: [{ id: 'r', method: 'GET', path: '/r', handler: './lib/evil.js' }] } })
  fs.symlinkSync(outsideDir, path.join(dirLink, 'lib'))
  t.exception(() => loadPlugin(dirLink), /ERR_PLUGIN_HANDLER_OUTSIDE_PLUGIN/, 'a symlinked dir leading outside is refused')

  t.absent(fs.existsSync(marker), 'the outside file never ran')

  const inside = path.join(FIXTURES_DIR, 'symlink-inside')
  writeFixture(inside, {
    'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes: [{ id: 'r', method: 'GET', path: '/r', handler: './c.js' }] },
    'real/c.js': '\'use strict\'\nmodule.exports = async () => ({})'
  })
  fs.symlinkSync(path.join(inside, 'real', 'c.js'), path.join(inside, 'c.js'))
  t.is(loadPlugin(inside).routes.length, 1, 'a symlink to a file inside the dir still loads')
})

test('loadPlugin - rejects a route path without a leading slash', (t) => {
  const dir = path.join(FIXTURES_DIR, 'path-no-slash')
  writeFixture(dir, {
    'mdk-plugin.json': { name: '@test/p', version: '1.0.0', routes: [{ id: 'r', method: 'GET', path: 'health', handler: './c.js' }] },
    'c.js': '\'use strict\'\nmodule.exports = async function () { return {} }'
  })
  t.exception(() => loadPlugin(dir), /ERR_PLUGIN_MANIFEST_INVALID.*path "health" must start with "\/"/)
})
