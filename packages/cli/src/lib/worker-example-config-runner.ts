/**
 * Child process for `readExampleConfig`: requires a Worker package's own
 * `smoke.config.js`, calls its `setup()`, and reports the device `opts` it
 * describes (`SmokeSpec.config`, the same object `mdk validate worker --smoke`
 * hands the runtime as the device's options).
 *
 * Runs in its own process because `setup()` is the package's code and it has
 * side effects by design: every in-repo example binds an ephemeral port for its
 * mock device. Anything it leaks — a socket, a timer, a child of its own — dies
 * with this process, so `mdk add` cannot inherit it.
 *
 * It has no imports of its own beyond `node:`, so it also runs as `.ts` (tests)
 * under Node's type stripping.
 *
 * Input (env): MDK_EXAMPLE_CONFIG_FILE (absolute path to the smoke config),
 * MDK_EXAMPLE_CONFIG_DEADLINE_MS.
 * Output (stdout, one sentinel-prefixed JSON line): { config } | { error }.
 */
import { createRequire } from 'node:module';

/**
 * Prefixes the result line. The parent scans for it from the end rather than
 * taking the last line, because a mock that logs to stdout on boot would
 * otherwise be read as the result.
 *
 * Duplicated in `worker-example-config.ts` rather than shared: importing it
 * from there would pull the parent's module graph into this process, and
 * importing it from here into the parent would run `main()` on the spot.
 */
const RESULT_SENTINEL = '##MDK_EXAMPLE_CONFIG##';

/** Fallback deadline, when the parent passes none. */
const DEFAULT_DEADLINE_MS = 8_000;

/** How long `teardown()` gets once `setup()` has answered. */
const TEARDOWN_MS = 1_000;

/**
 * Cuts the wait at `ms`. Deliberately not unref'd: against a `setup()` that
 * never settles this timer is the only handle keeping the loop alive, and an
 * unref'd one would let node exit 0 before it fires.
 */
function withDeadline<T>(run: () => T | Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error(`${label} did not settle within ${ms}ms`)), ms);
    Promise.resolve()
      .then(run)
      .then(resolvePromise, rejectPromise)
      .finally(() => clearTimeout(timer));
  });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  const file = process.env.MDK_EXAMPLE_CONFIG_FILE;
  const deadline = Number(process.env.MDK_EXAMPLE_CONFIG_DEADLINE_MS) || DEFAULT_DEADLINE_MS;
  let result: { config?: unknown; error?: string };
  let teardown: (() => unknown) | undefined;

  try {
    if (!file) throw new Error('no example config path given');
    const mod = createRequire(file)(file);
    if (typeof mod?.setup !== 'function') throw new Error('smoke.config.js exports no setup()');
    const spec = await withDeadline(() => mod.setup(), deadline, 'setup()');
    teardown = typeof spec?.teardown === 'function' ? spec.teardown : undefined;
    result = { config: spec?.config };
  } catch (error) {
    result = { error: message(error) };
  }

  // Always, even when setup() failed partway: it may still have bound a port
  // before throwing, and teardown is the package's own way to release it.
  if (teardown) {
    try {
      await withDeadline(teardown, TEARDOWN_MS, 'teardown()');
    } catch {
      // Nothing to report — the process is about to exit and take it with us.
    }
  }

  // The unref'd timer only fires if something is still holding the loop open —
  // a socket a missing or partial teardown left listening, which is the common
  // leak. Writing through the callback first avoids truncating a piped write.
  process.stdout.write(`${RESULT_SENTINEL}${JSON.stringify(result)}\n`, () => {
    setTimeout(exit, 250).unref();
  });
}

/**
 * Exiting also takes down anything `setup()` started as a *separate* process —
 * a simulator spawned rather than served in-process. Killing this pid alone
 * would leave such a grandchild holding its port.
 *
 * Only safe because the parent spawns us detached, which makes this process its
 * own group leader: without that, `-process.pid` would name the CLI's own group.
 * The env flag is the parent's confirmation, so a hand-run child cannot
 * accidentally signal its caller.
 */
function exit(): void {
  if (process.env.MDK_EXAMPLE_CONFIG_GROUP === '1') {
    try {
      process.kill(-process.pid, 'SIGKILL');
    } catch {
      // No group, or nothing left in it — fall through to a plain exit.
    }
  }
  process.exit(0);
}

void main();
