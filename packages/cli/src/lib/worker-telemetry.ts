import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WORKER_CONTRACT } from './worker-package.js';

/**
 * Sweep interval written into `spec.workers[].config` for a package whose contract
 * declares none, matching `templates/worker/mdk-contract.json`. Without an interval
 * from either place the runtime opens no telemetry store, so `snapshot` and
 * `aggregate` reads answer `ERR_TELEMETRY_STORE_DISABLED`.
 */
export const DEFAULT_TELEMETRY_POLL_INTERVAL_MS = 60000;

/** The key the runtime reads, in the contract and in `spec.workers[].config` alike. */
export const POLL_INTERVAL_KEY = 'telemetryPollIntervalMs';

/**
 * The sweep interval a worker package's own contract declares, or `undefined` when it
 * declares none (or the contract cannot be read — the callers here all run after the
 * package has been validated, so an unreadable contract is reported elsewhere).
 */
export function contractPollInterval(packageDir: string): number | undefined {
  const file = join(packageDir, WORKER_CONTRACT);
  if (!existsSync(file)) return undefined;
  try {
    const contract = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const value = contract[POLL_INTERVAL_KEY];
    return typeof value === 'number' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether this worker instance polls its devices, and so holds a telemetry store the
 * `snapshot` and `aggregate` reads can answer from.
 *
 * Mirrors the runtime's own precedence (`_telemetryConfig` in
 * `backend/core/mdk-worker/lib/worker-runtime.js`): `spec.workers[].config` wins over
 * the contract, and an explicit `null` there turns a vendor's polling off deliberately.
 */
export function storesTelemetry(contractInterval: unknown, config: unknown): boolean {
  const fromConfig =
    config && typeof config === 'object' ? (config as Record<string, unknown>)[POLL_INTERVAL_KEY] : undefined;
  const effective = fromConfig !== undefined ? fromConfig : contractInterval;
  return effective !== undefined && effective !== null;
}

/** True when the operator turned polling off on purpose, rather than never setting it. */
export function pollingTurnedOff(config: unknown): boolean {
  return (
    !!config && typeof config === 'object' && (config as Record<string, unknown>)[POLL_INTERVAL_KEY] === null
  );
}

/**
 * The one wording for a worker that will store nothing, so `mdk run` and
 * `mdk validate worker` say the same thing. `null` in the config is a deliberate
 * choice and gets no warning — see `pollingTurnedOff`.
 */
export function noTelemetryStoreWarning(workerName: string): string {
  return (
    `worker "${workerName}" stores no telemetry: neither its contract nor its \`config\` in mdk.yaml sets ` +
    `\`${POLL_INTERVAL_KEY}\`, so \`snapshot\` and \`aggregate\` reads answer ERR_TELEMETRY_STORE_DISABLED. ` +
    `Set it on the worker's entry (for example ${DEFAULT_TELEMETRY_POLL_INTERVAL_MS}), or \`null\` to say polling is off on purpose.`
  );
}
