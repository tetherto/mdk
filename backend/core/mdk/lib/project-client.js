'use strict'

// Connects a script to the Kernel of a stack started with `mdk run`, from the
// state that run leaves in the stack's state dir (<projectDir>/.mdk, or
// .mdk/stacks/<name> for `mdk run --file <name>.yaml`):
//
//   kernel.key                 the Kernel's HRPC public key
//   network.json               the resolved private-DHT settings (dhtFromProject)
//   trusted-keys/              keys the Kernel admits as callers
//   credentials/agents/<n>.json, credentials/apps/<app>.json
//                              service-account credentials written by `mdk sa add` / `mdk add app`
//
// The CLI owns these paths; a test in packages/cli builds them with its own
// path functions and reads them back through this module.

const fs = require('fs')
const path = require('path')
const debug = require('debug')('mdk:project-client')
const { setTimeout: sleep } = require('timers/promises')
const { callerKeyPair, publishTrustedKey, readTrustedKeys, trustedKeyFileProblem, TRUSTED_KEYS_RESCAN_MS } = require('./local-discovery')
const { dhtFromProject, projectStateDir } = require('./dht-bootstrap')

const KERNEL_KEY = /^[0-9a-f]{64}$/
// The same names `mdk sa` accepts: app:<app>, or an agent name.
const APP_ACCOUNT = /^app:([a-z][a-z0-9-]*)$/
const AGENT_ACCOUNT = /^[a-z][a-z0-9-]{0,62}$/
const CALLER_NAME = /^[a-z][a-z0-9-]{0,62}$/
// A request sent before the Kernel admits its key has its connection refused,
// and fails with CHANNEL_CLOSED seconds later. So a key waits out the Kernel's
// trusted-keys rescan, plus ADMIT_WAIT_MARGIN_MS, counted from when its file
// was written.
const ADMIT_WAIT_MARGIN_MS = 1000
const ADMIT_WAIT_MS = TRUSTED_KEYS_RESCAN_MS + ADMIT_WAIT_MARGIN_MS

// The account's credential file, relative to the stack's state dir.
function _accountCredential (account) {
  const app = APP_ACCOUNT.exec(account)
  if (app) return path.join('credentials', 'apps', `${app[1]}.json`)
  if (AGENT_ACCOUNT.test(account)) return path.join('credentials', 'agents', `${account}.json`)
  throw new Error(`ERR_MDK_ACCOUNT_INVALID: "${account}" is not a service account name; use an agent name of lowercase letters, digits, and dashes, or app:<app>`)
}

/**
 * A createMdkClient() config for the Kernel of a stack started with `mdk run`
 * in `projectDir`, signed in as a service account: `account` names it, or
 * `credential` is the path of its credential file (relative to projectDir).
 *
 * Creates (once) a caller key pair in `<state>/scripts/<caller>/identity/` and
 * publishes its public key to the stack's trusted-keys dir as
 * `script-<caller>.pub`. It resolves no sooner than `admitWaitMs` after that
 * file was written, the time the Kernel takes to admit a key it has not seen:
 * a new caller waits the full window even when the stack is not running, and
 * a later run with the same caller does not wait.
 *
 * @param {string} projectDir - the directory holding the stack's mdk.yaml
 * @param {object} opts
 * @param {string} [opts.account]     - an agent name (`mdk sa add <name>`) or `app:<app>`
 * @param {string} [opts.credential]  - a credential file instead of `account`
 * @param {string} [opts.caller]      - names this script's key pair (default `script`)
 * @param {string} [opts.stack]       - a stack started with `mdk run --file <stack>.yaml`
 * @param {number} [opts.admitWaitMs] - the admission window (default TRUSTED_KEYS_RESCAN_MS + 1000)
 * @returns {Promise<{ kernelKey: string, kernelKeyPair: object, kernelCredential: { name: string, privateKey: string },
 *   kernelBootstrap?: string[], kernelDhtHost?: string }>}
 */
async function clientConfigFromProject (projectDir, opts) {
  if (typeof projectDir !== 'string' || !projectDir.trim()) {
    throw new Error('ERR_MDK_PROJECT_DIR_REQUIRED: clientConfigFromProject needs the directory holding the stack mdk.yaml')
  }
  const { account, credential, caller = 'script', stack, admitWaitMs = ADMIT_WAIT_MS } = (opts && typeof opts === 'object') ? opts : {}
  if (account !== undefined && typeof account !== 'string') {
    throw new Error('ERR_MDK_ACCOUNT_INVALID: account must be a service account name string')
  }
  if (credential !== undefined && (typeof credential !== 'string' || !credential)) {
    throw new Error('ERR_MDK_CREDENTIAL_REQUIRED: credential must be the path of a credential file')
  }
  if (!account && credential === undefined) {
    throw new Error('ERR_MDK_CREDENTIAL_REQUIRED: pass { account } (a name from `mdk sa add`) or { credential } (the path of its credential file)')
  }
  if (account && credential !== undefined) {
    throw new Error('ERR_MDK_CREDENTIAL_REQUIRED: pass only one of { account } and { credential }')
  }
  const accountCredential = account ? _accountCredential(account) : null
  if (typeof caller !== 'string' || !CALLER_NAME.test(caller)) {
    throw new Error(`ERR_MDK_CALLER_NAME_INVALID: "${caller}"; use lowercase letters, digits, and dashes`)
  }
  if (typeof admitWaitMs !== 'number' || !Number.isFinite(admitWaitMs) || admitWaitMs < 0) {
    throw new Error(`ERR_MDK_ADMIT_WAIT_INVALID: ${admitWaitMs}; pass a number of milliseconds, 0 or more`)
  }

  const root = path.resolve(projectDir)
  let rootStat = null
  try { rootStat = fs.statSync(root) } catch (err) { if (err.code !== 'ENOENT') throw err }
  if (!rootStat || !rootStat.isDirectory()) {
    throw new Error(`ERR_MDK_PROJECT_DIR_NOT_FOUND: ${root} is not a directory; pass the directory holding the stack mdk.yaml`)
  }
  const stateDir = projectStateDir(root, stack)

  const keyFile = path.join(stateDir, 'kernel.key')
  let kernelKey
  try {
    kernelKey = fs.readFileSync(keyFile, 'utf8').trim().toLowerCase()
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    let stacks = []
    if (stack === undefined) {
      try { stacks = fs.readdirSync(path.join(stateDir, 'stacks')) } catch {}
    }
    const fix = stacks.length
      ? `the default stack has not run; this project has run stacks started with \`mdk run --file\`: ${stacks.join(', ')}. Pass { stack: '<name>' }`
      : `start the stack with \`mdk run${stack === undefined ? '' : ` --file ${stack}.yaml`}\` first`
    throw new Error(`ERR_KERNEL_KEY_FILE_NOT_FOUND: no Kernel key at ${keyFile}; ${fix}`)
  }
  if (!KERNEL_KEY.test(kernelKey)) throw new Error(`ERR_KERNEL_KEY_FILE_INVALID: ${keyFile} does not hold a 32-byte hex key; start the stack again with \`mdk run\``)

  const credFile = account ? path.join(stateDir, accountCredential) : path.resolve(root, credential)
  let raw
  try {
    raw = fs.readFileSync(credFile, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    const fix = !account ? 'create one with `mdk sa add <name>`' : APP_ACCOUNT.test(account) ? 'an app\'s credential is created by `mdk add app`' : `create it with \`mdk sa add ${account}\``
    throw new Error(`ERR_MDK_CREDENTIAL_NOT_FOUND: no credential at ${credFile}; ${fix}`)
  }
  let cred
  try {
    cred = JSON.parse(raw)
  } catch {
    // Not err.message: V8 quotes the input around the failure ("Unexpected
    // token 'x', ..."<10 chars>"... is not valid JSON"), so a file truncated
    // just past the key puts privateKeyPem bytes in an error a caller logs.
    throw new Error(`ERR_MDK_CREDENTIAL_INVALID: ${credFile} is not JSON`)
  }
  if (!cred || typeof cred.name !== 'string' || typeof cred.privateKeyPem !== 'string') {
    throw new Error(`ERR_MDK_CREDENTIAL_INVALID: ${credFile} has no name and privateKeyPem`)
  }
  if (account && cred.name !== account) {
    throw new Error(`ERR_MDK_CREDENTIAL_INVALID: ${credFile} is the credential of "${cred.name}", not "${account}"`)
  }

  const { bootstrap, dhtHost } = dhtFromProject(root, { stack })

  const kernelKeyPair = callerKeyPair(path.join(stateDir, 'scripts', caller, 'identity'))
  const trustedDir = path.join(stateDir, 'trusted-keys')
  const keyName = `script-${caller}`
  const pubFile = path.join(trustedDir, `${keyName}.pub`)
  const hex = kernelKeyPair.publicKey.toString('hex')
  const published = () => readTrustedKeys(trustedDir).some((k) => k.name === keyName && k.key === hex)
  if (!published()) {
    publishTrustedKey(trustedDir, keyName, hex)
    if (!published()) {
      throw new Error(`ERR_MDK_CALLER_KEY_NOT_PUBLISHED: the Kernel ignores ${pubFile}: ${trustedKeyFileProblem(pubFile) || 'it does not hold the key'}`)
    }
  }
  const wait = Math.max(0, fs.statSync(pubFile).mtimeMs + admitWaitMs - Date.now())
  if (wait > 0) {
    debug('caller %s published; waiting %d ms for the Kernel to admit it', caller, wait)
    await sleep(wait)
  }
  debug('caller %s signs in as %s', caller, cred.name)

  return {
    kernelKey,
    kernelKeyPair,
    kernelCredential: { name: cred.name, privateKey: cred.privateKeyPem },
    ...(bootstrap ? { kernelBootstrap: bootstrap } : {}),
    ...(dhtHost ? { kernelDhtHost: dhtHost } : {})
  }
}

module.exports = { clientConfigFromProject, ADMIT_WAIT_MS }
