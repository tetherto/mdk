import { accessSync, constants, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isMap, isSeq, parseDocument, type Document, type YAMLMap } from 'yaml';
import { readDependencies } from './add-package.js';
import { removeCredential } from './credentials.js';
import { uninstallPackage } from './npm.js';
import { mdkRbac } from './rbac.js';
import { applyStackRbac, type RbacApplyResult } from './rbac-kernel.js';
import { acquireEditLock, acquireRunLocks } from './run-lock.js';
import { splitPackageSubpath } from './runtime.js';
import { isLocalPackagePath } from './spec.js';

export interface RemoveAppResult {
  ok: boolean;
  message?: string;
  name?: string;
  package?: string;
  /** What left spec.rbac: the app's role, the bindings dropped whole, and the bindings its account was taken out of (by role). */
  rbac?: { roles: string[]; bindings: string[]; unbound: string[] };
  /** Its credential in `.mdk/credentials/apps/` was deleted (false: it had none). */
  credential?: boolean;
  /** The npm dependency; null for a local path package. */
  dependency?: { name: string; action: 'removed' | 'shared' | 'not-listed'; usedBy?: string[] } | null;
  /** The running Kernel's answer, when spec.rbac changed. */
  applied?: RbacApplyResult | { error: string };
}

const fail = (message: string): RemoveAppResult => ({ ok: false, message });

const npmName = (reference: unknown): string | null =>
  typeof reference === 'string' && reference && !isLocalPackagePath(reference) ? splitPackageSubpath(reference).pkg : null;

/** Takes the app's role, every binding to it, and its account in any other binding out of spec.rbac. */
function stripGrant(doc: Document, role: string, account: string): NonNullable<RemoveAppResult['rbac']> {
  const out = { roles: [] as string[], bindings: [] as string[], unbound: [] as string[] };
  const roles = doc.getIn(['spec', 'rbac', 'roles']);
  if (isSeq(roles)) {
    const kept = roles.items.filter((r) => !(isMap(r) && r.get('name') === role));
    if (kept.length < roles.items.length) out.roles.push(role);
    roles.items = kept;
  }
  const bindings = doc.getIn(['spec', 'rbac', 'bindings']);
  if (!isSeq(bindings)) return out;
  bindings.items = bindings.items.filter((b) => {
    if (!isMap(b)) return true;
    const bound = String(b.get('role'));
    if (bound === role) {
      out.bindings.push(bound);
      return false;
    }
    const subjects = b.get('subjects');
    if (!isSeq(subjects)) return true;
    const rest = subjects.items.filter((s) => !(isMap(s) && s.get('kind') === 'ServiceAccount' && s.get('name') === account));
    if (rest.length === subjects.items.length) return true;
    // A binding with no subjects left would make spec.rbac invalid.
    if (!rest.length) {
      out.bindings.push(bound);
      return false;
    }
    subjects.items = rest;
    out.unbound.push(bound);
    return true;
  });
  return out;
}

/**
 * `mdk remove app <name>`: undoes `mdk add app`. Refuses an unknown name or an app
 * that is running, before anything changes, and holds the app's run lock so it cannot
 * start meanwhile. Then uninstalls its npm package unless another app or worker uses
 * it, deletes its credential, removes its spec.apps entry and grant from mdk.yaml
 * (comments and formatting kept), and hands the new policy to a running Kernel.
 */
export async function removeApp(dir: string, name: string): Promise<RemoveAppResult> {
  const file = resolve(dir, 'mdk.yaml');
  if (!existsSync(file)) return fail(`No mdk.yaml in ${dir}. Pass --dir <project>.`);
  // Taken before the read, not just around the write: the whole document is
  // written back at the end, so a copy read before another removal landed would
  // restore the app it removed — without its package or credential, which are
  // already gone. The app's own run lock below cannot do this, since two
  // removals of different apps never contend for it.
  const edit = acquireEditLock(dir);
  try {
    return await removeAppLocked(dir, file, name);
  } finally {
    edit.release();
  }
}

async function removeAppLocked(dir: string, file: string, name: string): Promise<RemoveAppResult> {
  const doc = parseDocument(readFileSync(file, 'utf8'));
  if (doc.errors.length) return fail(`mdk.yaml does not parse: ${doc.errors[0]!.message}`);

  const apps = doc.getIn(['spec', 'apps']);
  const entries = isSeq(apps) ? (apps.items.filter(isMap) as YAMLMap[]) : [];
  const entry = entries.find((a) => a.get('name') === name);
  if (!isSeq(apps) || !entry) {
    const names = entries.map((a) => String(a.get('name')));
    return fail(`spec.apps has no app named "${name}"${names.length ? ` (it lists ${names.join(', ')})` : ''}; nothing was changed.`);
  }
  try {
    accessSync(file, constants.W_OK);
  } catch {
    return fail('mdk.yaml is not writable; nothing was changed.');
  }
  let lock: { release(): void };
  try {
    lock = acquireRunLocks(dir, [{ kind: 'app', name }]);
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).split('\n')[0];
    return fail(`${reason} Stop the stack first with \`mdk stop\`; nothing was changed.`);
  }

  const reference = String(entry.get('package') ?? '');
  const pkg = npmName(reference);
  let dependency: RemoveAppResult['dependency'] = null;
  let rbac: NonNullable<RemoveAppResult['rbac']>;
  let credential: boolean;
  // `mdk stop` signals every run-lock holder: finish the removal rather than stop half way.
  const ignoreSigterm = (): void => {};
  process.on('SIGTERM', ignoreSigterm);
  try {
    if (pkg) {
      const workers = doc.getIn(['spec', 'workers']);
      const usedBy = [
        ...entries.filter((a) => a !== entry).map((a) => ['app', a] as const),
        ...(isSeq(workers) ? (workers.items.filter(isMap) as YAMLMap[]) : []).map((w) => ['worker', w] as const),
      ]
        .filter(([, e]) => npmName(e.get('package')) === pkg)
        .map(([kind, e]) => `${kind} ${String(e.get('name'))}`);
      if (usedBy.length) dependency = { name: pkg, action: 'shared', usedBy };
      else if (readDependencies(dir)[pkg] === undefined) dependency = { name: pkg, action: 'not-listed' };
      else {
        const res = uninstallPackage(dir, pkg);
        if (!res.ok) return fail(`${res.message} mdk.yaml was not changed.`);
        dependency = { name: pkg, action: 'removed' };
      }
    }

    // mdk.yaml last: until it is written, running this again finishes a removal that stopped part way.
    credential = removeCredential(dir, mdkRbac().serviceAccountFor(name));
    apps.items = apps.items.filter((a) => a !== entry);
    rbac = stripGrant(doc, mdkRbac().roleNameFor(name), mdkRbac().serviceAccountFor(name));
    writeFileSync(file, doc.toString(), 'utf8');
  } catch (error) {
    return fail(`${error instanceof Error ? error.message : String(error)}. Run \`mdk remove app ${name}\` again to finish.`);
  } finally {
    lock.release();
    process.off('SIGTERM', ignoreSigterm);
  }

  let applied: RemoveAppResult['applied'];
  if (rbac.roles.length || rbac.bindings.length || rbac.unbound.length) {
    try {
      applied = await applyStackRbac(dir);
    } catch (error) {
      applied = { error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { ok: true, name, package: reference, rbac, credential, dependency, ...(applied ? { applied } : {}) };
}
