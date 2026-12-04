import { theme } from './theme.js';

/** A booted component the CLI must take down before it exits. */
export interface Stoppable {
  /** Shown while it is being stopped, e.g. `worker demo-miner`. */
  label: string;
  stop: () => unknown | Promise<unknown>;
}

/** Exit status for a signal-initiated stop — 128 + SIGINT, the shell convention. */
const SIGNAL_EXIT = 130;

/** How long a graceful stop gets before the process is taken down anyway. */
const GRACE_MS = 5000;

/**
 * Takes ownership of Ctrl+C for a foreground `mdk run`, of the terminal closing (SIGHUP), and of PM2's stop request
 * for a detached one. Returns a function that hands the signals back, for a caller that owns them only for a while.
 *
 * Components are stopped in the order given (reverse boot order), but the
 * process exits no matter what they do: a stop that throws is skipped, a stop
 * that hangs is abandoned after `GRACE_MS`, and a second signal exits on the
 * spot. That guarantee is the point — every port this process holds is released
 * when the user asks it to stop, instead of a wedged shutdown leaving a listener
 * bound to a port nobody can find.
 */
export function installShutdown(components: Stoppable[]): () => void {
  let stopping = false;
  // A closed terminal has nobody to read the progress lines, and writing to it can fail.
  let say = (text: string): void => {
    process.stderr.write(text);
  };

  const shutdown = (signal: string): void => {
    if (stopping) {
      // Second Ctrl+C: the user is done waiting.
      process.exit(SIGNAL_EXIT);
    }
    stopping = true;
    if (signal === 'SIGHUP') say = () => {};
    say(`\n${theme.muted(`Stopping (${signal})…`)}\n`);

    const gracefully = (async () => {
      for (const component of components) {
        try {
          await component.stop();
        } catch (error) {
          say(
            theme.muted(
              `  ${component.label} did not stop cleanly: ` +
                `${error instanceof Error ? error.message : String(error)}\n`,
            ),
          );
        }
      }
    })();

    // `unref` so a finished shutdown is never held open by this timer.
    const forced = new Promise<'timeout'>((resolve) => {
      setTimeout(() => resolve('timeout'), GRACE_MS).unref();
    });

    void Promise.race([gracefully, forced]).then((outcome) => {
      if (outcome === 'timeout') {
        say(theme.warn(`Shutdown timed out after ${GRACE_MS}ms — forcing exit.\n`));
      } else {
        say(`${theme.muted('Stopped.')}\n`);
      }
      process.exit(SIGNAL_EXIT);
    });
  };

  // SIGHUP too: the dashboard dev server runs in its own process group, so closing the terminal hangs up only this
  // process, and without a stop here Vite would outlive it holding its port. App children would exit once their IPC
  // channel closed, but get a graceful stop this way.
  const onSignal = (signal: NodeJS.Signals): void => shutdown(signal);
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, onSignal);

  // Run by PM2 with `shutdown_with_message` (`mdk run --detach` on Windows, which has no signal one process can send
  // another to stop it gracefully), a stop arrives as a 'shutdown' message on the IPC channel instead.
  const onMessage = (message: unknown): void => {
    if (message === 'shutdown') shutdown('shutdown');
  };
  if (process.send) process.on('message', onMessage);

  return () => {
    for (const signal of signals) process.off(signal, onSignal);
    process.off('message', onMessage);
  };
}
