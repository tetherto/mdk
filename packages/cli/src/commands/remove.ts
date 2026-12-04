import type { Command } from 'commander';
import { examples } from '../lib/help.js';
import { removeApp, type RemoveAppResult } from '../lib/remove-app.js';
import { theme, tick } from '../lib/theme.js';

function render(r: RemoveAppResult): string {
  const lines = [`${tick} Removed app ${theme.label(r.name!)} ${theme.muted(`(${r.package})`)}`, `  ${theme.muted('mdk.yaml')} removed from ${theme.key('spec.apps')}`];
  for (const role of r.rbac!.roles) lines.push(`  ${theme.muted('mdk.yaml')} removed role ${theme.key(role)} from spec.rbac`);
  for (const role of r.rbac!.bindings) lines.push(`  ${theme.muted('mdk.yaml')} removed the binding to ${theme.key(role)} from spec.rbac`);
  for (const role of r.rbac!.unbound) lines.push(`  ${theme.muted('mdk.yaml')} took ${theme.label(`app:${r.name}`)} out of the binding to ${theme.key(role)}`);
  lines.push(`  ${theme.muted('credential')} ${r.credential ? 'deleted' : 'none to delete'}`);
  const d = r.dependency;
  if (d?.action === 'removed') lines.push(`  ${theme.muted('package.json')} dependency ${theme.value(d.name)} removed`);
  if (d?.action === 'shared') lines.push(`  ${theme.muted('package.json')} kept ${theme.value(d.name)}: ${d.usedBy!.join(', ')} still uses it`);
  if (d?.action === 'not-listed') lines.push(`  ${theme.muted('package.json')} does not list ${theme.value(d.name)}; nothing to uninstall`);
  const a = r.applied;
  if (a && 'error' in a) lines.push(`  ${theme.warn('policy')} not applied: ${a.error.split('\n')[0]}`);
  else if (a?.ok) lines.push(`  ${theme.muted('policy')} the Kernel enforces ${theme.value(a.local.version)}`);
  else if (a) lines.push(`  ${theme.muted('policy')} ${a.message}`);
  return `${lines.join('\n')}\n`;
}

// Group B — Remove
export function registerRemove(program: Command): void {
  const remove = program
    .command('remove')
    .usage('<command> [options]')
    .summary('Remove an app added with mdk add app')
    .description('Remove an app from mdk.yaml, package.json, spec.rbac and .mdk/credentials.')
    .addHelpText('after', examples('mdk remove app ops-center'));

  remove
    .command('app')
    .argument('<name>', 'The app\'s name in mdk.yaml (spec.apps[].name)')
    .summary('Remove an app: its spec.apps entry, grant, credential and package')
    .description(
      'Undo `mdk add app`: remove the spec.apps entry (keeping the file\'s comments and formatting), the app-<name> role ' +
        'and its binding in spec.rbac, and the credential in .mdk/credentials/apps/<name>.json; run `npm uninstall` on the ' +
        'package unless another app or worker entry uses it; then apply the policy to a running Kernel. A running app, or a name ' +
        'mdk.yaml does not list, is refused and nothing changes.',
    )
    .option('--dir <path>', 'Project directory (the one holding mdk.yaml)', '.')
    .addHelpText('after', examples('mdk remove app ops-center', 'mdk remove app ops --dir ./site'))
    .action(async (name: string, opts: { dir: string }) => {
      let result: RemoveAppResult;
      try {
        result = await removeApp(opts.dir, name);
      } catch (error) {
        result = { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
      if (result.ok) return void process.stdout.write(render(result));
      process.stderr.write(`${theme.warn('error')}: ${result.message}\n`);
      process.exitCode = 1;
    });
}
