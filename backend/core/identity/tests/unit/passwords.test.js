'use strict'

const test = require('brittle')
const { hashPassword, verifyPassword, checkPassword } = require('../../index')
const { FAST_SCRYPT } = require('./helpers')

test('hash and verify', async (t) => {
  const hash = await hashPassword('correct horse battery', FAST_SCRYPT)
  t.ok(hash.startsWith('scrypt$1024$8$1$'))
  t.ok(await verifyPassword('correct horse battery', hash))
  t.absent(await verifyPassword('correct horse batterY', hash))
  t.not(hash, await hashPassword('correct horse battery', FAST_SCRYPT), 'salted')
})

test('normalizes unicode before hashing', async (t) => {
  const hash = await hashPassword('café-password-1', FAST_SCRYPT)
  t.ok(await verifyPassword('café-password-1', hash))
})

test('length rules', async (t) => {
  t.exception(() => checkPassword('short'), /ERR_IDENTITY_PASSWORD_WEAK/)
  t.exception(() => checkPassword('x'.repeat(2000)), /ERR_IDENTITY_PASSWORD_WEAK/)
  await t.exception(hashPassword('short'), /ERR_IDENTITY_PASSWORD_WEAK/)
})

test('malformed stored hashes never verify', async (t) => {
  for (const stored of [undefined, '', 'bcrypt$x', 'scrypt$a$b$c$d$e', 'scrypt$1024$8$1$AA']) {
    t.absent(await verifyPassword('correct horse battery', stored))
  }
  t.absent(await verifyPassword(123, 'scrypt$1024$8$1$AA$AA'))
})

test('default parameters are OWASP-equivalent, and needsRehash spots weaker ones', async (t) => {
  const { DEFAULT_PARAMS, needsRehash } = require('../../lib/passwords')
  t.alike({ ...DEFAULT_PARAMS }, { N: 32768, r: 8, p: 3 }, 'N=2^15, r=8, p=3: the work of N=2^17, p=1')
  const weak = await hashPassword('correct horse battery', FAST_SCRYPT)
  t.ok(needsRehash(weak, DEFAULT_PARAMS))
  t.absent(needsRehash(weak, FAST_SCRYPT))
  t.ok(needsRehash('not-a-hash', FAST_SCRYPT))
  t.absent(needsRehash(undefined, FAST_SCRYPT))
})
