'use strict'

const test = require('brittle')
const CommentsService = require('../../../lib/kit/services/comments.service')

function createService (records = {}, opts = {}) {
  let seq = 0
  const svc = new CommentsService({
    loadThing: async (req) => records[req.thingId],
    saveThing: async (thg) => { records[thg.id] = thg },
    checkThingExists: (req) => {
      if (!records[req.thingId]) throw new Error('ERR_THING_NOTFOUND')
    },
    generateId: () => `c-${++seq}`,
    ...opts
  })
  return { svc, records }
}

test('saveThingComment appends a comment with id/ts/user', async (t) => {
  const { svc, records } = createService({ d1: { id: 'd1' } })

  const res = await svc.saveThingComment({ thingId: 'd1', comment: 'hello', user: 'op' })
  t.is(res, 1)
  t.is(records.d1.comments.length, 1)
  t.is(records.d1.comments[0].comment, 'hello')
  t.is(records.d1.comments[0].user, 'op')
  t.is(records.d1.comments[0].id, 'c-1')
})

test('saveThingComment rejects unknown device', async (t) => {
  const { svc } = createService()
  await t.exception(svc.saveThingComment({ thingId: 'nope', comment: 'x', user: 'op' }), /ERR_THING_NOTFOUND/)
})

test('editThingComment enforces ownership and existence', async (t) => {
  const { svc, records } = createService({ d1: { id: 'd1' } })
  await svc.saveThingComment({ thingId: 'd1', comment: 'v1', user: 'op' })
  const commentId = records.d1.comments[0].id

  await t.exception(svc.editThingComment({ thingId: 'd1', id: 'missing', comment: 'x', user: 'op' }), /ERR_THING_COMMENT_NOTFOUND/)
  await t.exception(svc.editThingComment({ thingId: 'd1', id: commentId, comment: 'x', user: 'other' }), /ERR_COMMENT_ACCESS_DENIED/)

  await svc.editThingComment({ thingId: 'd1', id: commentId, comment: 'v2', user: 'op' })
  t.is(records.d1.comments[0].comment, 'v2')
})

test('deleteThingComment removes the comment', async (t) => {
  const { svc, records } = createService({ d1: { id: 'd1' } })
  await svc.saveThingComment({ thingId: 'd1', comment: 'v1', user: 'op' })
  const commentId = records.d1.comments[0].id

  await t.exception(svc.deleteThingComment({ thingId: 'd1', id: commentId, user: 'other' }), /ERR_COMMENT_ACCESS_DENIED/)

  await svc.deleteThingComment({ thingId: 'd1', id: commentId, user: 'op' })
  t.is(records.d1.comments.length, 0)

  await t.exception(svc.deleteThingComment({ thingId: 'd1', id: commentId, user: 'op' }), /ERR_THING_COMMENT_NOTFOUND/)
})

test('comments require a user and refuse author-less comments', async (t) => {
  const { svc, records } = createService({ d1: { id: 'd1', comments: [{ id: 'old', comment: 'x', ts: 1 }] } })
  await t.exception(svc.saveThingComment({ thingId: 'd1', comment: 'hi' }), /ERR_COMMENT_USER_REQUIRED/)
  await t.exception(svc.editThingComment({ thingId: 'd1', id: 'old', comment: 'y' }), /ERR_COMMENT_USER_REQUIRED/)
  await t.exception(svc.editThingComment({ thingId: 'd1', id: 'old', comment: 'y', user: 'anyone' }), /ERR_COMMENT_ACCESS_DENIED/)
  t.is(records.d1.comments[0].comment, 'x')
})

test('authenticated ctx.user wins over a caller-supplied user', async (t) => {
  const { svc, records } = createService({ d1: { id: 'd1' } })
  await svc.saveThingComment({ thingId: 'd1', comment: 'v1' }, { user: 'alice' })
  t.is(records.d1.comments[0].user, 'alice')
  const id = records.d1.comments[0].id

  await t.exception(svc.editThingComment({ thingId: 'd1', id, comment: 'x', user: 'alice' }, { user: 'mallory' }), /ERR_COMMENT_USER_MISMATCH/)
  await t.exception(svc.deleteThingComment({ thingId: 'd1', id }, { user: 'mallory' }), /ERR_COMMENT_ACCESS_DENIED/)
  await svc.editThingComment({ thingId: 'd1', id, comment: 'v2' }, { user: 'alice' })
  t.is(records.d1.comments[0].comment, 'v2')
})

test('requireAuthenticatedUser refuses calls without ctx.user', async (t) => {
  const { svc } = createService({ d1: { id: 'd1' } }, { requireAuthenticatedUser: true })
  await t.exception(svc.saveThingComment({ thingId: 'd1', comment: 'hi', user: 'op' }), /ERR_COMMENT_USER_UNAUTHENTICATED/)
  t.is(await svc.saveThingComment({ thingId: 'd1', comment: 'hi' }, { user: 'op' }), 1)
})

test('two comments saved at once both land when the host serializes the change', async (t) => {
  // `loadThing` hands back a copy, as a real store does: read, change and write
  // as separate steps means the second writer saves a record it read before the
  // first one landed, and the first comment is gone. The host's queue is only a
  // fix if the whole read-change-save runs inside it.
  const records = { d1: { id: 'd1' } }
  let seq = 0
  let writes = Promise.resolve()
  const serialize = (fn) => {
    const run = writes.then(fn, fn)
    writes = run.then(() => {}, () => {})
    return run
  }

  const svc = new CommentsService({
    loadThing: async (req) => structuredClone(records[req.thingId]),
    saveThing: async (thg) => { records[thg.id] = thg },
    mutateThing: (req, change) => serialize(async () => {
      const thg = structuredClone(records[req.thingId])
      await change(thg)
      records[thg.id] = thg
      return thg
    }),
    checkThingExists: () => {},
    generateId: () => `c-${++seq}`
  })

  await Promise.all([
    svc.saveThingComment({ thingId: 'd1', comment: 'first', user: 'op' }),
    svc.saveThingComment({ thingId: 'd1', comment: 'second', user: 'op' })
  ])

  t.is(records.d1.comments.length, 2, 'neither comment overwrites the other')
  t.alike(records.d1.comments.map((c) => c.comment).sort(), ['first', 'second'])
})
