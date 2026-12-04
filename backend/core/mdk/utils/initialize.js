'use strict'

const fs = require('fs')
const path = require('path')
const { MDK_ROOT } = require('./constants')

// Kernel and gateway configs are package code: resolved by name, never by
// their position in a checkout, so this works from an npm install too.
const packageDir = (name) => path.dirname(require.resolve(`${name}/package.json`))
const gatewayPackageDir = () => packageDir('@tetherto/mdk-gateway')
const kernelPackageDir = () => packageDir('@tetherto/mdk-kernel')

// Points the tmp tree's worker stub at the installed @tetherto/mdk-gateway
// worker, relative to <root>/<MDK_ROOT>/workers (in the monorepo the
// workspace link resolves to backend/core/gateway).
const httpNodeWrkStub = (rootStoreDir) => {
  const target = path.join(gatewayPackageDir(), 'workers', 'http.node.wrk')
  let rel = path.relative(path.join(rootStoreDir, 'workers'), target).split(path.sep).join('/')
  if (!rel.startsWith('.')) rel = `./${rel}`
  return `module.exports = require(${JSON.stringify(rel).replace(/"/g, "'")})\n`
}

const TEMPLATE = {
  dirs: [
    'config/facs',
    'db',
    'workers'
  ],
  files: {
    'workers/http.node.wrk.js': httpNodeWrkStub
  }
}

const resolveSource = (dir, filename) => {
  const plain = path.join(dir, filename)
  const example = path.join(dir, `${filename}.example`)
  if (fs.existsSync(plain)) return plain
  if (fs.existsSync(example)) return example
  return null
}

// Copy every `<name>.example` in srcDir to destDir/<name> unless it exists.
const copyExamples = (srcDir, destDir) => {
  if (!fs.existsSync(srcDir)) return
  for (const entry of fs.readdirSync(srcDir)) {
    if (!entry.endsWith('.example')) continue
    const dest = path.join(destDir, entry.slice(0, -'.example'.length))
    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(srcDir, entry), dest)
  }
}

/**
 * Seeds the `<root>/tmp` config tree from the example configs shipped in the
 * installed @tetherto/mdk-kernel and @tetherto/mdk-gateway packages. Existing
 * files are left untouched.
 *
 * opts.root     where the `tmp` tree is created. Required.
 * opts.sources  accepted as the default for opts.root (older callers passed
 *               the MDK checkout here).
 */
module.exports = (opts = {}) => {
  const base = opts.root || opts.sources
  if (typeof base !== 'string' || !base.trim()) {
    throw new Error('ERR_MDK_INIT_ROOT_REQUIRED: initialize() needs opts.root — where the config tree is created')
  }
  const rootStoreDir = path.join(path.resolve(base), MDK_ROOT)

  for (const dir of TEMPLATE.dirs) {
    fs.mkdirSync(path.join(rootStoreDir, dir), { recursive: true })
  }

  const gatewayConfigDir = path.join(gatewayPackageDir(), 'config')
  const commonDest = path.join(rootStoreDir, 'config', 'common.json')
  if (!fs.existsSync(commonDest)) {
    const src = resolveSource(gatewayConfigDir, 'common.json')
    if (src) fs.copyFileSync(src, commonDest)
  }

  copyExamples(path.join(kernelPackageDir(), 'config'), path.join(rootStoreDir, 'config'))
  copyExamples(path.join(gatewayConfigDir, 'facs'), path.join(rootStoreDir, 'config', 'facs'))

  for (const [relPath, content] of Object.entries(TEMPLATE.files)) {
    const filePath = path.join(rootStoreDir, relPath)
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, typeof content === 'function' ? content(rootStoreDir) : content, 'utf8')
    }
  }
}
