import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installShutdown, type Stoppable } from '../../src/lib/shutdown.js';

describe('installShutdown', () => {
  let handlers: Record<string, (signal: NodeJS.Signals) => void>;
  let stderrLines: string[];
  let exitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    handlers = {};
    vi.spyOn(process, 'on').mockImplementation(((event: string, cb: (signal: NodeJS.Signals) => void) => {
      handlers[event] = cb;
      return process;
    }) as typeof process.on);
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stderrLines = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string) => {
      stderrLines.push(String(chunk));
      return true;
    }) as typeof process.stderr.write);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('registers SIGINT, SIGTERM and SIGHUP handlers', () => {
    installShutdown([]);
    expect(handlers.SIGINT).toBeInstanceOf(Function);
    expect(handlers.SIGTERM).toBeInstanceOf(Function);
    expect(handlers.SIGHUP).toBeInstanceOf(Function);
  });

  // The dashboard's dev server runs in its own process group: closing the
  // terminal hangs up only the CLI, which must take Vite down with it.
  it('stops on SIGHUP without writing to the closed terminal', async () => {
    const stop = vi.fn();
    installShutdown([{ label: 'dashboard', stop }]);
    handlers.SIGHUP('SIGHUP');
    await vi.advanceTimersByTimeAsync(0);

    expect(stop).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(130);
    expect(stderrLines).toEqual([]);
  });

  it('hands every signal back when released', () => {
    const off = vi.spyOn(process, 'off');
    installShutdown([])();
    for (const event of ['SIGINT', 'SIGTERM', 'SIGHUP', 'message']) {
      expect(off).toHaveBeenCalledWith(event, handlers[event] ?? expect.any(Function));
    }
  });

  it('stops components in the given order and exits 130 on success', async () => {
    const order: string[] = [];
    const components: Stoppable[] = [
      {
        label: 'gateway',
        stop: () => {
          order.push('gateway');
        },
      },
      {
        label: 'kernel',
        stop: async () => {
          order.push('kernel');
        },
      },
    ];
    installShutdown(components);
    handlers.SIGINT('SIGINT');
    await vi.advanceTimersByTimeAsync(0);

    expect(order).toEqual(['gateway', 'kernel']);
    expect(exitSpy).toHaveBeenCalledWith(130);
    expect(stderrLines.join('')).toContain('Stopping (SIGINT)');
    expect(stderrLines.join('')).toContain('Stopped.');
  });

  it('logs and continues past a component whose stop() throws', async () => {
    const goodStop = vi.fn();
    const components: Stoppable[] = [
      {
        label: 'bad',
        stop: () => {
          throw new Error('boom');
        },
      },
      { label: 'good', stop: goodStop },
    ];
    installShutdown(components);
    handlers.SIGTERM('SIGTERM');
    await vi.advanceTimersByTimeAsync(0);

    expect(stderrLines.join('')).toContain('bad did not stop cleanly: boom');
    expect(goodStop).toHaveBeenCalled();
  });

  it('stringifies a non-Error value thrown by stop()', async () => {
    const components: Stoppable[] = [
      {
        label: 'weird',
        stop: () => {
          throw 'not an Error instance';
        },
      },
    ];
    installShutdown(components);
    handlers.SIGTERM('SIGTERM');
    await vi.advanceTimersByTimeAsync(0);

    expect(stderrLines.join('')).toContain('weird did not stop cleanly: not an Error instance');
  });

  it('forces an exit after the grace period when a component hangs', async () => {
    const components: Stoppable[] = [{ label: 'stuck', stop: () => new Promise(() => {}) }];
    installShutdown(components);
    handlers.SIGINT('SIGINT');
    await vi.advanceTimersByTimeAsync(5000);

    expect(stderrLines.join('')).toContain('Shutdown timed out after 5000ms');
    expect(exitSpy).toHaveBeenCalledWith(130);
  });

  it('exits immediately on a second signal while still stopping', async () => {
    const components: Stoppable[] = [{ label: 'stuck', stop: () => new Promise(() => {}) }];
    installShutdown(components);
    handlers.SIGINT('SIGINT');
    handlers.SIGINT('SIGINT');

    expect(exitSpy).toHaveBeenCalledWith(130);
  });

  it("stops on PM2's 'shutdown' message (shutdown_with_message, on Windows) when run with an IPC channel", async () => {
    const send = process.send;
    process.send = (() => true) as typeof process.send;
    try {
      const stop = vi.fn();
      installShutdown([{ label: 'kernel', stop }]);
      const onMessage = handlers.message as unknown as (message: unknown) => void;
      onMessage({ type: 'other' });
      expect(stop).not.toHaveBeenCalled();
      onMessage('shutdown');
      await vi.advanceTimersByTimeAsync(0);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(stderrLines.join('')).toContain('Stopping (shutdown)');
      expect(exitSpy).toHaveBeenCalledWith(130);
    } finally {
      process.send = send;
    }
  });

  it('listens for no message without an IPC channel', () => {
    const send = process.send;
    process.send = undefined;
    try {
      installShutdown([]);
      expect(handlers.message).toBeUndefined();
    } finally {
      process.send = send;
    }
  });
});
