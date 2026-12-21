import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';
import { collectDoctor } from '../../src/commands/doctor.js';
import { collectEnvironment } from '../../src/lib/status.js';

afterEach(cleanupTmpDirs);

/** A project on disk with a valid mdk.yaml and one Worker whose MDK dependency is not installed. */
function projectOnDisk(): string {
  const dir = makeTmpDir('mdk-doctor-collect-');
  writeFileSync(
    join(dir, 'mdk.yaml'),
    ['apiVersion: mdk/v1', 'kind: Stack', 'metadata:', '  name: collect', 'spec:', '  kernel: {}', '  gateway:', '    port: 3847',
      '  workers:', '    - name: rig', '      package: ./workers/rig', '  apps: []', ''].join('\n'),
  );
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'collect', dependencies: { rig: 'file:./workers/rig' } }));
  mkdirSync(join(dir, 'workers', 'rig'), { recursive: true });
  writeFileSync(join(dir, 'workers', 'rig', 'package.json'), JSON.stringify({ dependencies: { '@tetherto/mdk-worker': '^0.14.0' } }));
  return dir;
}

// Nothing mocked: the real environment checks and the real dependency check, on a real directory.
describe('collectDoctor', () => {
  it('reports the environment mdk status reports, and the dependency check on the declared packages', () => {
    const dir = projectOnDisk();
    const report = collectDoctor(dir);

    expect(report.project).toBe(dir);
    expect(report.environment).toEqual(collectEnvironment(dir).environment);
    expect(report.environment.spec).toMatchObject({ found: true, valid: true, stack: 'collect' });
    expect(report.dependencies.manifests).toEqual(['package.json', 'workers/rig/package.json']);
    expect(report.dependencies.findings).toEqual([
      expect.objectContaining({ level: 'error', code: 'not-installed', package: '@tetherto/mdk-worker', manifest: 'workers/rig/package.json' }),
    ]);
    expect(report.ok).toBe(false);
  });

  it('writes nothing to the project', () => {
    const dir = projectOnDisk();
    const before = readdirSync(dir, { recursive: true }).sort();
    collectDoctor(dir);
    expect(readdirSync(dir, { recursive: true }).sort()).toEqual(before);
  });

  it('refuses a directory that does not exist', () => {
    const missing = join(makeTmpDir(), 'nope');
    expect(() => collectDoctor(missing)).toThrow(`No such directory: ${missing}`);
  });
});
