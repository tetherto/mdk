import { describe, expect, it } from 'vitest';
import { parseSource } from '../../src/lib/package-source.js';

describe('parseSource', () => {
  it('reads npm names, scopes, versions and subpaths', () => {
    expect(parseSource('mdk-app-demo', 'app')).toEqual({ kind: 'npm', installSpec: 'mdk-app-demo', packageName: 'mdk-app-demo' });
    expect(parseSource('@your-org/ops@1.2.3', 'app')).toEqual({ kind: 'npm', installSpec: '@your-org/ops@1.2.3', packageName: '@your-org/ops' });
    expect(parseSource('@your-org/ops/apps/site', 'app')).toEqual({
      kind: 'npm',
      installSpec: '@your-org/ops',
      packageName: '@your-org/ops',
      subpath: 'apps/site',
    });
    expect(parseSource('@your-org/ops@^2/apps/site', 'app')).toMatchObject({ installSpec: '@your-org/ops@^2', subpath: 'apps/site' });
    expect(parseSource('pkg@latest/sub', 'app')).toMatchObject({ kind: 'npm', installSpec: 'pkg@latest', subpath: 'sub' });
  });

  it('reads every GitHub form', () => {
    for (const raw of [
      'github:owner/repo#v1',
      'owner/repo#v1',
      'https://github.com/owner/repo#v1',
      'https://github.com/owner/repo.git#v1',
      'git+https://github.com/owner/repo.git#v1',
    ]) {
      expect(parseSource(raw, 'app')).toEqual({ kind: 'github', installSpec: 'github:owner/repo#v1' });
    }
    expect(parseSource('  owner/repo ', 'app').installSpec).toBe('github:owner/repo');
  });

  it('rejects what is neither', () => {
    expect(() => parseSource('', 'app')).toThrow(/Give a package source/);
    expect(() => parseSource('github:nope', 'app')).toThrow(/not a valid GitHub source/);
    expect(() => parseSource('@scope', 'app')).toThrow(/not a valid npm package/);
    expect(() => parseSource('@/x', 'app')).toThrow(/not a valid npm package/);
    expect(() => parseSource('Bad Name', 'app')).toThrow(/not a valid npm package name/);
    expect(() => parseSource('pkg@', 'app')).toThrow(/empty version/);
    expect(() => parseSource('pkg@1 2', 'app')).toThrow(/cannot take as one argument/);
    expect(() => parseSource('owner/repo#$(id)', 'app')).toThrow(/not a valid package subpath/);
    expect(() => parseSource('@your-org/ops/../../etc', 'app')).toThrow(/not a valid package subpath/);
  });

  it('refuses a path with a pointer to mdk.yaml, instead of reading ../x as a GitHub repo', () => {
    for (const raw of ['../my-app', './apps/ops', '/srv/apps/ops', 'file:../x', '~/apps/x', 'my-app-1.0.0.tgz']) {
      expect(() => parseSource(raw, 'app'), raw).toThrow(/is a path\. `mdk add` installs from npm or GitHub/);
      expect(() => parseSource(raw, 'app'), raw).toThrow(/package: \.\/apps\/<name>/);
    }
  });

  it('points a Worker path at --path, not at an apps/ entry in mdk.yaml', () => {
    for (const raw of ['./my-worker-1.0.0.tgz', 'file:../my-worker', '../workers/x']) {
      expect(() => parseSource(raw, 'worker'), raw).toThrow(/`mdk add worker --path <dir>`/);
      expect(() => parseSource(raw, 'worker'), raw).not.toThrow(/apps\/<name>/);
    }
  });

  it('refuses a bare tarball name, which npm would install as a local file rather than from the registry', () => {
    for (const raw of [
      'my-worker-1.0.0.tgz',
      'my-worker.tar.gz',
      'my-worker.tar',
      'My-Worker.TGZ',
      'my-worker.tgz/apps/ops',
      'my-worker.tgz@1.0.0',
      'my-worker@1.0.0.tgz',
      '@scope/w@1.0.0.tgz',
    ]) {
      expect(() => parseSource(raw, 'worker'), raw).toThrow(/is a path\..*`mdk add worker --path <dir>`/);
    }
    // A name that only contains the extension text is still a package.
    expect(parseSource('tgz-tools', 'app').installSpec).toBe('tgz-tools');
    expect(parseSource('tar', 'app').installSpec).toBe('tar');
  });

  it('reads a GitHub repo or ref ending in .tar, and a scoped .tgz name, as npm does: not as a file', () => {
    expect(parseSource('github:owner/repo#release.tar', 'app').installSpec).toBe('github:owner/repo#release.tar');
    expect(parseSource('owner/repo.tar', 'app').installSpec).toBe('github:owner/repo.tar');
    expect(parseSource('https://github.com/owner/repo#v1.tgz', 'app').installSpec).toBe('github:owner/repo#v1.tgz');
    expect(parseSource('@scope/w-1.0.0.tgz', 'app').installSpec).toBe('@scope/w-1.0.0.tgz');
    expect(parseSource('@scope/w.tgz@1.0.0', 'app').installSpec).toBe('@scope/w.tgz@1.0.0');
  });
});

describe('parseSource refs', () => {
  it('refuses a GitHub ref that starts with "-", which a git or npm command could read as an option', () => {
    for (const source of ['github:org/repo#--upload-pack=x', 'org/repo#-x', 'https://github.com/org/repo#--foo']) {
      expect(() => parseSource(source, 'app'), source).toThrow();
    }
    expect(parseSource('github:org/repo#release/1.x', 'app').installSpec).toBe('github:org/repo#release/1.x');
    expect(parseSource('github:org/repo#v1.2-rc', 'app').installSpec).toBe('github:org/repo#v1.2-rc');
  });
});
