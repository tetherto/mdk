'use strict'

// Lifecycle helpers: shutdown(handle) teardown across the handle shapes,
// and onShutdown() idempotency + signal registration. Signal handlers call
// process.exit, so we never emit a real signal — we invoke the returned handler
// with process.exit stubbed, and always remove listeners in teardown so they
// don't leak across the brittle run.

const test = require('brittle')
const { shutdown, onShutdown, _signalShutdown } = require('../../index')

test('shutdown - kernel-like handle: drains _cleanup last-registered first, then stops', async (t) => {
  const order = []
  const handle = {
    _cleanup: [async () => order.push('c1'), async () => order.push('c2')],
    stop: () => { order.push('stop'); return Promise.resolve() }
  }
  const registered = [...handle._cleanup]
  await shutdown(handle)
  t.alike(order, ['c2', 'c1', 'stop'], 'cleanups before stop, in reverse registration order')
  t.is(handle.__mdkShutdownDone, true)
  t.ok(handle._cleanup.length === registered.length && handle._cleanup.every((fn, i) => fn === registered[i]),
    'the cleanup list itself is left as registered, not reversed in place')

  await shutdown(handle) // idempotent
  t.alike(order, ['c2', 'c1', 'stop'], 'second call is a no-op')
})

test('shutdown - a Gateway registered after a Worker stops before it, and a failing cleanup does not stop the rest', async (t) => {
  // The teardown guide's pattern: the Worker's stop is pushed, then startGateway({ kernel }) pushes the Gateway's.
  const order = []
  const kernel = {
    _cleanup: [
      async () => order.push('trusted-keys admitter'),
      async () => { order.push('worker'); throw new Error('boom') },
      async () => order.push('gateway')
    ],
    stop: async () => { order.push('kernel') }
  }
  await shutdown(kernel)
  t.alike(order, ['gateway', 'worker', 'trusted-keys admitter', 'kernel'])
})

test('shutdown - runtime-worker-like handle: promise stop()', async (t) => {
  let stopped = false
  const handle = { stop: async () => { stopped = true } }
  await shutdown(handle)
  t.is(stopped, true)
  t.is(handle.__mdkShutdownDone, true)
})

test('shutdown - gateway-like handle: callback stop()', async (t) => {
  let stopped = false
  const handle = { stop: (cb) => { stopped = true; cb() } }
  await shutdown(handle)
  t.is(stopped, true)
  t.is(handle.__mdkShutdownDone, true)
})

test('shutdown - tolerates null and partial handles', async (t) => {
  await shutdown(null) // no throw
  await shutdown({}) // no stop, no cleanup
  t.pass('null and empty handles are safe')
})

test('onShutdown - runs cleanup once and registers SIGINT + SIGTERM', async (t) => {
  const realExit = process.exit
  const intBefore = process.listenerCount('SIGINT')
  const termBefore = process.listenerCount('SIGTERM')

  process.exit = () => {} // swallow; handler continues past it

  let cleanups = 0
  const handler = onShutdown(async () => { cleanups++ })

  t.is(process.listenerCount('SIGINT'), intBefore + 1, 'registered a SIGINT listener')
  t.is(process.listenerCount('SIGTERM'), termBefore + 1, 'registered a SIGTERM listener')

  t.teardown(() => {
    process.exit = realExit
    process.removeListener('SIGINT', handler)
    process.removeListener('SIGTERM', handler)
  })

  await handler()
  await handler() // duplicate signal / manual re-invoke
  t.is(cleanups, 1, 'cleanup ran exactly once (idempotent)')
})

test('onShutdown - handlers share one shutdown: all run, last-registered first, then one exit', async (t) => {
  const realExit = process.exit
  const order = []
  process.exit = () => { order.push('exit') }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const slow = onShutdown(async () => { await sleep(50); order.push('slow') }, { forceMs: 5000 })
  const fast = onShutdown(async () => { order.push('fast') })
  t.teardown(() => {
    process.exit = realExit
    for (const h of [slow, fast]) {
      process.removeListener('SIGINT', h)
      process.removeListener('SIGTERM', h)
    }
  })

  await Promise.all([fast(), slow()]) // one signal reaches every handler
  t.alike(order, ['fast', 'slow', 'exit'], 'the slow cleanup is not cut off, and the process exits once')
})

test('onShutdown - an emitted signal runs every handler, though Node detaches each once listener before calling it', async (t) => {
  const realExit = process.exit
  const order = []
  let exited
  const done = new Promise((resolve) => { exited = resolve })
  process.exit = () => { order.push('exit'); exited() }
  t.teardown(() => { process.exit = realExit })

  // SIGUSR2 keeps the emitted signal away from the test runner's own handlers.
  onShutdown(async () => { order.push('first-registered') }, { signals: ['SIGUSR2'] })
  onShutdown(async () => { order.push('last-registered') }, { signals: ['SIGUSR2'] })
  process.emit('SIGUSR2')
  await done

  t.alike(order, ['last-registered', 'first-registered', 'exit'], 'the invoked handler keeps its own cleanup')
  t.is(process.listenerCount('SIGUSR2'), 0, 'both once listeners are gone')
})

test('onShutdown - a second signal during the shutdown is held and reported, not left to Node\'s default action', async (t) => {
  const realExit = process.exit
  const realError = console.error
  const order = []
  const stderr = []
  let exited
  const done = new Promise((resolve) => { exited = resolve })
  let release
  const slow = new Promise((resolve) => { release = resolve })
  process.exit = () => { order.push('exit'); exited() }
  console.error = (...args) => { stderr.push(args.join(' ')) }
  t.teardown(() => { process.exit = realExit; console.error = realError })

  onShutdown(async () => { order.push('first-registered') }, { signals: ['SIGUSR2'] })
  onShutdown(async () => { await slow; order.push('last-registered') }, { signals: ['SIGUSR2'] })
  process.emit('SIGUSR2')
  t.is(process.listenerCount('SIGUSR2'), 1, 'the shutdown holds the signal while its cleanups run')
  process.emit('SIGUSR2', 'SIGUSR2') // Ctrl+C pressed again; Node passes the signal name
  release()
  await done

  t.alike(order, ['last-registered', 'first-registered', 'exit'], 'every cleanup still ran')
  t.ok(/SIGUSR2 received again/.test(stderr[0]), 'the repeat signal is reported on stderr')
  t.is(process.listenerCount('SIGUSR2'), 0, 'the hold is released when the shutdown ends')
})

test('onShutdown - a handler removed from its signals before shutdown does not run', async (t) => {
  const realExit = process.exit
  process.exit = () => {}
  const ran = []
  const kept = onShutdown(async () => { ran.push('kept') })
  const removed = onShutdown(async () => { ran.push('removed') })
  for (const sig of ['SIGINT', 'SIGTERM']) process.removeListener(sig, removed)
  t.teardown(() => {
    process.exit = realExit
    process.removeListener('SIGINT', kept)
    process.removeListener('SIGTERM', kept)
  })

  await kept()
  t.alike(ran, ['kept'], 'removing the handler cancelled its cleanup')
})

test('onShutdown - a throwing cleanup is skipped, the rest run, and the process exits 1 with the error on stderr', async (t) => {
  const realExit = process.exit
  const realError = console.error
  const codes = []
  const stderr = []
  process.exit = (code) => { codes.push(code) }
  console.error = (...args) => { stderr.push(args) }

  const ran = []
  const first = onShutdown(async () => { ran.push('first') })
  const failing = onShutdown(async () => { throw new Error('db.close failed') })
  t.teardown(() => {
    process.exit = realExit
    console.error = realError
    for (const h of [first, failing]) {
      process.removeListener('SIGINT', h)
      process.removeListener('SIGTERM', h)
    }
  })

  await failing() // must not reject
  t.alike(ran, ['first'], 'the cleanup registered before the failing one still ran')
  t.alike(codes, [1], 'exits non-zero, so a supervisor sees the failed cleanup')
  t.is(stderr.length, 1)
  t.ok(stderr[0].some(a => a instanceof Error && a.message === 'db.close failed'), 'the error is printed to stderr')
})

test('onShutdown - a cleanup still running at forceMs force-exits with code 1', async (t) => {
  const realExit = process.exit
  const realError = console.error
  const codes = []
  const stderr = []
  let forced
  const forcedP = new Promise((resolve) => { forced = resolve })
  process.exit = (code) => { codes.push(code); if (code === 1) forced() }
  console.error = (...args) => { stderr.push(args.join(' ')) }

  // Hangs until the force timer fires, then resolves so the shared shutdown
  // finishes and clears its latch for later tests.
  const handler = onShutdown(() => forcedP, { forceMs: 20 })
  t.teardown(() => {
    process.exit = realExit
    console.error = realError
    process.removeListener('SIGINT', handler)
    process.removeListener('SIGTERM', handler)
  })

  // The force timer is unref'd; keep the loop alive until it fires.
  const keepAlive = setInterval(() => {}, 1000)
  await handler()
  clearInterval(keepAlive)
  t.is(codes[0], 1, 'the force timer exits non-zero, so a supervisor sees the cut-off cleanup')
  t.ok(/forced exit after 20 ms/.test(stderr[0]), 'the forced exit is printed to stderr')
})

test('onShutdown - handleSignals kernel: a Worker stop() that rejects inside kernel._cleanup exits 1 after the rest run', async (t) => {
  const realExit = process.exit
  const realError = console.error
  const codes = []
  const stderr = []
  const order = []
  process.exit = (code) => { codes.push(code) }
  console.error = (...args) => { stderr.push(args) }

  // getKernel({ handleSignals: true }) registers _signalShutdown(kernel).
  const kernel = {
    _cleanup: [
      async () => order.push('trusted-keys admitter'),
      async () => { order.push('worker'); throw new Error('worker.stop failed') }
    ],
    stop: async () => { order.push('kernel') }
  }
  const handler = onShutdown(_signalShutdown(kernel))
  t.teardown(() => {
    process.exit = realExit
    console.error = realError
    process.removeListener('SIGINT', handler)
    process.removeListener('SIGTERM', handler)
  })

  await handler()
  t.alike(order, ['worker', 'trusted-keys admitter', 'kernel'], 'the steps after the failing Worker still ran')
  t.alike(codes, [1], 'exits non-zero, so a supervisor sees the failed Worker stop')
  t.is(stderr.length, 1, 'the error is printed once, not again by the outer drain')
  t.ok(stderr[0].some(a => a instanceof Error && a.message === 'worker.stop failed'), 'the Worker error is printed to stderr')
})

test('onShutdown - handleSignals kernel: a rejected kernel.stop() exits 1', async (t) => {
  const realExit = process.exit
  const realError = console.error
  const codes = []
  const stderr = []
  process.exit = (code) => { codes.push(code) }
  console.error = (...args) => { stderr.push(args) }

  const kernel = { _cleanup: [], stop: async () => { throw new Error('kernel.stop failed') } }
  const handler = onShutdown(_signalShutdown(kernel))
  t.teardown(() => {
    process.exit = realExit
    console.error = realError
    process.removeListener('SIGINT', handler)
    process.removeListener('SIGTERM', handler)
  })

  await handler()
  t.alike(codes, [1])
  t.ok(stderr[0].some(a => a instanceof Error && a.message === 'kernel.stop failed'))
})

test('onShutdown - an error caught before a later cleanup hangs is printed before the forced exit', async (t) => {
  const realExit = process.exit
  const realError = console.error
  const codes = []
  const stderr = []
  let forced
  const forcedP = new Promise((resolve) => { forced = resolve })
  process.exit = (code) => { codes.push(code); if (code === 1) forced() }
  console.error = (...args) => { stderr.push(args) }

  // Last-registered runs first: the failing cleanup, then the hung one. The
  // hung one resolves once the force timer fires so the latch clears.
  const hung = onShutdown(() => forcedP, { forceMs: 20 })
  const failing = onShutdown(async () => { throw new Error('db.close failed') }, { forceMs: 20 })
  t.teardown(() => {
    process.exit = realExit
    console.error = realError
    for (const h of [hung, failing]) {
      process.removeListener('SIGINT', h)
      process.removeListener('SIGTERM', h)
    }
  })

  const keepAlive = setInterval(() => {}, 1000)
  await failing()
  clearInterval(keepAlive)
  t.is(codes[0], 1, 'force-exits non-zero')
  t.ok(stderr[0].some(a => a instanceof Error && a.message === 'db.close failed'), 'the earlier error, with its stack, is printed first')
  t.ok(/forced exit after 20 ms/.test(stderr[1].join(' ')), 'then the forced exit')
})

test('onShutdown - rejects a forceMs that is not a finite number >= 0, registering nothing', async (t) => {
  const intBefore = process.listenerCount('SIGINT')
  for (const forceMs of ['5000', NaN, Infinity, -1, null, 2 ** 31]) {
    t.exception(() => onShutdown(() => {}, { forceMs }), /ERR_SHUTDOWN_FORCE_MS_INVALID/, `forceMs ${String(forceMs)}`)
  }
  t.is(process.listenerCount('SIGINT'), intBefore, 'no signal handler was registered')
})

test('onShutdown - accepts forceMs at the bounds, 0 and Node\'s timer limit 2^31 - 1', async (t) => {
  for (const forceMs of [0, 2 ** 31 - 1]) {
    const handler = onShutdown(() => {}, { forceMs })
    process.removeListener('SIGINT', handler)
    process.removeListener('SIGTERM', handler)
    t.pass(`forceMs ${forceMs} accepted`)
  }
})

test('getKernel / startGateway - reject an invalid shutdownForceMs before starting anything', async (t) => {
  const { getKernel, startGateway } = require('../../index')
  await t.exception(getKernel({ handleSignals: true, shutdownForceMs: '5000' }), /ERR_SHUTDOWN_FORCE_MS_INVALID: shutdownForceMs/)
  await t.exception(startGateway({ handleSignals: true, shutdownForceMs: -1 }), /ERR_SHUTDOWN_FORCE_MS_INVALID: shutdownForceMs/)
  await t.exception(getKernel({ handleSignals: true, shutdownForceMs: 2 ** 31 }), /ERR_SHUTDOWN_FORCE_MS_INVALID: shutdownForceMs/)
})
