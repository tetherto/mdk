import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';
import {
  contractPollInterval,
  noTelemetryStoreWarning,
  pollingTurnedOff,
  storesTelemetry,
  DEFAULT_TELEMETRY_POLL_INTERVAL_MS,
} from '../../src/lib/worker-telemetry.js';

afterEach(() => cleanupTmpDirs());

/** A package directory whose contract is `contract`. */
function pkg(contract: unknown): string {
  const dir = makeTmpDir();
  writeFileSync(join(dir, 'mdk-contract.json'), JSON.stringify(contract), 'utf8');
  return dir;
}

describe('contractPollInterval', () => {
  it('reads the interval the contract declares', () => {
    expect(contractPollInterval(pkg({ telemetryPollIntervalMs: 300000 }))).toBe(300000);
  });

  it('is undefined for a contract without one, a non-number, or no readable contract', () => {
    expect(contractPollInterval(pkg({ contractVersion: '1' }))).toBeUndefined();
    expect(contractPollInterval(pkg({ telemetryPollIntervalMs: '60000' }))).toBeUndefined();
    expect(contractPollInterval(makeTmpDir())).toBeUndefined();
  });
});

describe('storesTelemetry', () => {
  it('polls when either the contract or the config sets an interval', () => {
    expect(storesTelemetry(60000, undefined)).toBe(true);
    expect(storesTelemetry(undefined, { telemetryPollIntervalMs: 60000 })).toBe(true);
    expect(storesTelemetry(300000, { telemetryPollIntervalMs: 10000 })).toBe(true);
  });

  it('does not poll with neither, and lets config null turn a vendor interval off', () => {
    expect(storesTelemetry(undefined, undefined)).toBe(false);
    expect(storesTelemetry(undefined, { mock: true })).toBe(false);
    // The runtime's own precedence: config wins over the contract, null means off.
    expect(storesTelemetry(300000, { telemetryPollIntervalMs: null })).toBe(false);
  });
});

describe('pollingTurnedOff', () => {
  it('is true only for an explicit null, not for an absent key', () => {
    expect(pollingTurnedOff({ telemetryPollIntervalMs: null })).toBe(true);
    expect(pollingTurnedOff({ telemetryPollIntervalMs: 60000 })).toBe(false);
    expect(pollingTurnedOff({ mock: true })).toBe(false);
    expect(pollingTurnedOff(undefined)).toBe(false);
  });
});

describe('noTelemetryStoreWarning', () => {
  it('names the worker, the key, the error and the default', () => {
    const text = noTelemetryStoreWarning('rig');
    expect(text).toContain('"rig"');
    expect(text).toContain('telemetryPollIntervalMs');
    expect(text).toContain('ERR_TELEMETRY_STORE_DISABLED');
    expect(text).toContain(String(DEFAULT_TELEMETRY_POLL_INTERVAL_MS));
  });
});
