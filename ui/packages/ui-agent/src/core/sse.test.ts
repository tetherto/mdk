import { describe, expect, it, vi } from 'vitest'

import type { WireEvent } from './events'
import {
  ALL_FIXTURES,
  controllableStream,
  FIXTURES,
  streamOf,
  toSseText,
} from '../test-utils/fixtures'
import { EVENT, isTerminal } from './events'
import {
  ERR_STREAM_IDLE,
  ERR_STREAM_OVERFLOW,
  ERR_STREAM_TRUNCATED,
  MAX_FRAME_CHARS,
  parseFrame,
  readAgentStream,
  readFrames,
  StreamOverflowError,
} from './sse'

async function collect(stream: ReadableStream<Uint8Array>): Promise<WireEvent[]> {
  const events: WireEvent[] = []
  for await (const event of readAgentStream(stream)) events.push(event)
  return events
}

describe('parseFrame', () => {
  it('reads the data line and ignores the redundant event line', () => {
    expect(parseFrame('event: token\ndata: {"type":"token","text":"hi"}')).toEqual({
      type: 'token',
      text: 'hi',
    })
  })

  it('returns null for a frame with no data line', () => {
    expect(parseFrame(': keepalive')).toBeNull()
  })

  it('returns null rather than throwing on unparseable JSON', () => {
    expect(parseFrame('data: {not json')).toBeNull()
  })

  it('reads a frame written with CRLF line endings', () => {
    // Legal per the spec, and what a proxy that normalises line endings produces.
    expect(parseFrame('event: token\r\ndata: {"type":"token","text":"hi"}')).toEqual({
      type: 'token',
      text: 'hi',
    })
  })

  it('joins a payload split across several data lines', () => {
    // Also legal: the spec concatenates the data lines with newlines.
    expect(parseFrame('data: {"type":"token",\ndata: "text":"hi"}')).toEqual({
      type: 'token',
      text: 'hi',
    })
  })
})

describe('readFrames', () => {
  it('reassembles a frame split across chunk boundaries', async () => {
    const text = toSseText(FIXTURES.readCount!.events)
    const half = Math.floor(text.length / 2)
    const payloads: unknown[] = []
    for await (const payload of readFrames(streamOf([text.slice(0, half), text.slice(half)]))) {
      payloads.push(payload)
    }
    expect(payloads).toHaveLength(FIXTURES.readCount!.events.length)
  })

  it('yields a final frame that arrived without its trailing blank line', async () => {
    const payloads: unknown[] = []
    for await (const payload of readFrames(streamOf(['data: {"type":"done"}']))) {
      payloads.push(payload)
    }
    expect(payloads).toEqual([{ type: 'done' }])
  })

  it('separates frames written with CRLF', async () => {
    const text
      = 'data: {"type":"token","text":"a"}\r\n\r\n'
        + 'data: {"type":"done"}\r\n\r\n'
    const payloads: unknown[] = []
    for await (const payload of readFrames(streamOf([text]))) payloads.push(payload)

    expect(payloads).toEqual([{ type: 'token', text: 'a' }, { type: 'done' }])
  })

  it('separates frames when the CRLF pair straddles a chunk boundary', async () => {
    const payloads: unknown[] = []
    const chunks = ['data: {"type":"token","text":"a"}\r', '\n\r\ndata: {"type":"done"}\n\n']
    for await (const payload of readFrames(streamOf(chunks))) payloads.push(payload)

    expect(payloads).toEqual([{ type: 'token', text: 'a' }, { type: 'done' }])
  })

  it('flushes a multibyte character split across the last two reads', async () => {
    // The decoder holds the incomplete sequence; without a final flush the bytes
    // are dropped and the frame fails to parse.
    const text = 'data: {"type":"token","text":"°C"}\n\n'
    const bytes = new TextEncoder().encode(text)
    const split = text.indexOf('°') + 1

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, split))
        controller.enqueue(bytes.slice(split))
        controller.close()
      },
    })

    const payloads: unknown[] = []
    for await (const payload of readFrames(stream)) payloads.push(payload)

    expect(payloads).toEqual([{ type: 'token', text: '°C' }])
  })
})

describe('readFrames — a stream that never closes a frame', () => {
  /** One complete frame whose payload is `chars` long. */
  const frameOf = (chars: number) =>
    `data: ${JSON.stringify({ type: 'token', text: 'x'.repeat(chars) })}\n\n`

  it('gives up once the frame being assembled passes the cap', async () => {
    // A producer that writes no blank line is never slicing anything off the
    // buffer, so it grows for as long as the socket is open. Every read resolves
    // promptly, so the idle deadlines never see it: this is the only thing that
    // does.
    const tenth = Math.ceil(MAX_FRAME_CHARS / 10)
    const stream = streamOf(Array.from({ length: 11 }, () => 'x'.repeat(tenth)))

    await expect(async () => {
      for await (const _ of readFrames(stream)) void _
    }).rejects.toThrow(StreamOverflowError)
  })

  it('does not count frames it has already drained', async () => {
    // The regression this cap could easily introduce: the check runs after the
    // complete frames are sliced off, so a turn that streams far more than the
    // cap in total — which every long answer does — must pass untouched, even
    // when it arrives as one read.
    const frames = Array.from({ length: 12 }, () => frameOf(Math.ceil(MAX_FRAME_CHARS / 10)))
    const payloads: unknown[] = []

    for await (const payload of readFrames(streamOf([frames.join('')]))) payloads.push(payload)

    expect(payloads).toHaveLength(12)
  })

  it('yields a large final frame that arrived without its trailing blank line', async () => {
    const text = 'y'.repeat(Math.ceil(MAX_FRAME_CHARS / 2))
    const unterminated = `data: ${JSON.stringify({ type: 'token', text })}`
    const payloads: unknown[] = []

    for await (const payload of readFrames(streamOf([unterminated]))) payloads.push(payload)

    expect(payloads).toEqual([{ type: 'token', text }])
  })

  it('does not apply the cap to the post-EOF flush', async () => {
    // The exemption is only observable in one place. The read loop throws on
    // anything over the cap, so a stream that reaches EOF has a buffer of at
    // most MAX_FRAME_CHARS — and the sole way to exceed it afterwards is to sit
    // exactly on the cap and have `decoder.decode()` flush a replacement
    // character for a multibyte sequence that was cut off mid-way.
    //
    // Hence the dangling 0xC3 below: the lead byte of a two-byte sequence whose
    // continuation never arrives. The decoder holds it back while streaming, so
    // the loop sees exactly MAX_FRAME_CHARS and does not throw; the flush then
    // turns it into U+FFFD and the buffer is MAX_FRAME_CHARS + 1. A cap check
    // added after the flush would fire here, and nowhere else.
    const complete = 'data: {"type":"token","text":"a"}\n\n'
    const atTheCap = 'x'.repeat(MAX_FRAME_CHARS)
    const encoded = new TextEncoder().encode(complete + atTheCap)

    const bytes = new Uint8Array(encoded.length + 1)
    bytes.set(encoded)
    bytes[encoded.length] = 0xC3

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    })

    const payloads: unknown[] = []
    for await (const payload of readFrames(stream)) payloads.push(payload)

    // Reaching here at all is the assertion: the generator ran to completion
    // rather than throwing StreamOverflowError on the flush.
    expect(payloads).toEqual([{ type: 'token', text: 'a' }])
  })

  it('ends the turn with a single overflow error, keeping what already streamed', async () => {
    const token: WireEvent = { type: EVENT.TOKEN, text: 'partial', turnId: 't1', seq: 1, ts: 0 }
    const stream = streamOf([
      toSseText([token]),
      `data: ${'z'.repeat(MAX_FRAME_CHARS + 1)}`,
    ])

    const events: WireEvent[] = []
    for await (const event of readAgentStream(stream)) events.push(event)

    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({ type: EVENT.TOKEN, text: 'partial' })
    expect(events[1]).toMatchObject({ type: EVENT.ERROR, error: ERR_STREAM_OVERFLOW })
  })
})

describe('readAgentStream — a connection that goes quiet', () => {
  it('ends the turn when nothing arrives inside the deadline', async () => {
    // The gateway sends no heartbeats, so a socket held open by a wedged agent or a
    // half-closed proxy looks exactly like a turn that is still thinking. Left
    // alone, the consumer parks forever and the panel stays busy until a reload.
    const live = controllableStream()
    const events: WireEvent[] = []
    const options = { idleTimeoutMs: 20, firstEventIdleTimeoutMs: 20 }

    for await (const event of readAgentStream(live.stream, undefined, options)) {
      events.push(event)
    }

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: EVENT.ERROR, error: ERR_STREAM_IDLE })
  })

  it('keeps waiting for the first event long after it would give up mid-stream', async () => {
    // The wait before the first event is the model routing, not a dead socket:
    // measured against a local 4B thinking model, the first event arrived at 61s,
    // twice the between-events deadline. Giving up there abandons a healthy turn.
    const live = controllableStream()
    const events: WireEvent[] = []

    const consume = (async () => {
      const options = { idleTimeoutMs: 20, firstEventIdleTimeoutMs: 5_000 }
      for await (const event of readAgentStream(live.stream, undefined, options)) {
        events.push(event)
      }
    })()

    // Well past the between-events deadline, still inside the first-event one.
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(events).toHaveLength(0)

    // And once it has spoken, the narrow deadline is the one that applies — so the
    // turn ends on the between-events limit rather than waiting out the first-event one.
    live.push({ type: EVENT.TOOL_CALL, name: 'count_devices', args: {}, turnId: 't', seq: 0, ts: 0 })
    await consume

    expect(events.map((event) => event.type)).toEqual([EVENT.TOOL_CALL, EVENT.ERROR])
    expect(events.at(-1)).toMatchObject({ error: ERR_STREAM_IDLE })
  })

  it('keeps waiting while an approval is outstanding', async () => {
    // Silence there is legitimate: the producer is parked on a human, and only
    // auto-rejects after its own approvalTimeoutMs.
    const live = controllableStream()
    const events: WireEvent[] = []

    const consume = (async () => {
      const options = { idleTimeoutMs: 20, approvalIdleTimeoutMs: 5_000 }
      for await (const event of readAgentStream(live.stream, undefined, options)) {
        events.push(event)
      }
    })()

    live.push({ type: EVENT.TOOL_CALL, name: 'act_device', args: {}, turnId: 't', seq: 0, ts: 0 })
    live.push({
      type: EVENT.PENDING_APPROVAL,
      name: 'act_device',
      args: {},
      approvalId: 'a1',
      turnId: 't',
      seq: 1,
      ts: 0,
    })
    await vi.waitFor(() => expect(events).toHaveLength(2))

    // Well past the streaming deadline, still inside the approval one.
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(events).toHaveLength(2)

    live.push({ type: EVENT.DONE, turnId: 't', seq: 2, ts: 0 })
    live.close()
    await consume

    expect(events.at(-1)?.type).toBe(EVENT.DONE)
  })

  it('takes 0 as no deadline at all', async () => {
    // The catalog's stand-in gateway and any host with its own supervision want the
    // parser to wait indefinitely rather than second-guess them.
    const live = controllableStream()
    const events: WireEvent[] = []

    const consume = (async () => {
      for await (const event of readAgentStream(live.stream, undefined, { idleTimeoutMs: 0 })) {
        events.push(event)
      }
    })()

    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(events).toHaveLength(0)

    live.push({ type: EVENT.DONE, turnId: 't', seq: 0, ts: 0 })
    live.close()
    await consume

    expect(events.at(-1)?.type).toBe(EVENT.DONE)
  })
})

describe('readAgentStream — contract invariants', () => {
  it.each(ALL_FIXTURES.map((fixture) => [fixture.name, fixture] as const))(
    '%s ends with exactly one terminal event, and it is last',
    async (_name, fixture) => {
      const events = await collect(streamOf([toSseText(fixture.events)]))
      const terminals = events.filter((event) => isTerminal(event))

      expect(terminals).toHaveLength(1)
      expect(isTerminal(events.at(-1)!)).toBe(true)
    },
  )

  it.each(ALL_FIXTURES.map((fixture) => [fixture.name, fixture] as const))(
    '%s never emits a tool_result without a preceding tool_call of the same name',
    async (_name, fixture) => {
      const events = await collect(streamOf([toSseText(fixture.events)]))
      const called = new Set<string>()

      for (const event of events) {
        if (event.type === EVENT.TOOL_CALL) called.add(event.name)
        if (event.type === EVENT.TOOL_RESULT) expect(called.has(event.name)).toBe(true)
      }
    },
  )

  it('emits pending_approval only between a tool_call and its tool_result', async () => {
    const events = await collect(streamOf([toSseText(FIXTURES.writeApproved!.events)]))
    const types = events.map((event) => event.type)

    expect(types.indexOf(EVENT.TOOL_CALL)).toBeLessThan(types.indexOf(EVENT.PENDING_APPROVAL))
    expect(types.indexOf(EVENT.PENDING_APPROVAL)).toBeLessThan(types.indexOf(EVENT.TOOL_RESULT))
  })

  it('drops unknown event types instead of throwing (invariant 5)', async () => {
    const text
      = 'data: {"type":"telepathy","turnId":"t","seq":0,"ts":0}\n\n'
        + 'data: {"type":"done","turnId":"t","seq":1,"ts":1}\n\n'

    const events = await collect(streamOf([text]))
    expect(events.map((event) => event.type)).toEqual([EVENT.DONE])
  })

  it('drops anything after the terminal event', async () => {
    const text
      = 'data: {"type":"done","turnId":"t","seq":0,"ts":0}\n\n'
        + 'data: {"type":"token","text":"late","turnId":"t","seq":1,"ts":1}\n\n'

    const events = await collect(streamOf([text]))
    expect(events).toHaveLength(1)
  })

  it('synthesizes a terminal error when the socket closes with no terminal event', async () => {
    // The stream route hijacks the reply, so a failure after the headers are
    // sent closes the socket with no error frame and no done.
    const text = 'data: {"type":"token","text":"partial","turnId":"t","seq":0,"ts":0}\n\n'

    const events = await collect(streamOf([text]))
    expect(events.at(-1)).toMatchObject({ type: EVENT.ERROR, error: ERR_STREAM_TRUNCATED })
  })

  it('leaves a well-formed stream untouched', async () => {
    const events = await collect(streamOf([toSseText(FIXTURES.decline!.events)]))
    expect(events).toEqual(FIXTURES.decline!.events)
  })
})

describe('readAgentStream — abort', () => {
  it('stops a read parked waiting for the next token', async () => {
    // Aborting a fetch whose headers already arrived does not reliably unblock a
    // pending body read, which is exactly where an abort lands mid-answer.
    // Cancelling the reader is what ends it.
    const controller = new AbortController()
    const live = controllableStream()
    const events: WireEvent[] = []

    const consume = (async () => {
      for await (const event of readAgentStream(live.stream, controller.signal)) {
        events.push(event)
      }
    })()

    live.push({ type: EVENT.TOKEN, text: 'half', turnId: 't', seq: 0, ts: 0 })
    await vi.waitFor(() => expect(events).toHaveLength(1))

    controller.abort()
    await expect(consume).resolves.toBeUndefined()
  })

  it('does not synthesize a truncation error for an abort', () => {
    // The operator stopping a turn is not a failure and must not be reported as one.
    const controller = new AbortController()
    controller.abort()
    const live = controllableStream()

    return expect(collect2(live.stream, controller.signal)).resolves.toEqual([])
  })
})

async function collect2(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<WireEvent[]> {
  const events: WireEvent[] = []
  for await (const event of readAgentStream(stream, signal)) events.push(event)
  return events
}

describe('decline vs error', () => {
  it('a decline is tokens plus done, with no tool_call (invariant 4)', async () => {
    const events = await collect(streamOf([toSseText(FIXTURES.decline!.events)]))

    expect(events.some((event) => event.type === EVENT.TOOL_CALL)).toBe(false)
    expect(events.some((event) => event.type === EVENT.TOKEN)).toBe(true)
    expect(events.at(-1)?.type).toBe(EVENT.DONE)
  })

  it('an error turn is terminal on error, not done', async () => {
    const events = await collect(streamOf([toSseText(FIXTURES.errorMidturn!.events)]))
    expect(events.at(-1)?.type).toBe(EVENT.ERROR)
  })
})
