import type { Command } from 'commander';
import { addPackage, type AddPackageResult, type PackageKind } from '../lib/add-package.js';
import { grantLine } from '../lib/grant-report.js';
import { examples } from '../lib/help.js';
import { theme, tick, arrow } from '../lib/theme.js';
import { SMOKE_CONFIG_FILE } from '../lib/worker-smoke.js';

interface AddOpts {
  dir: string;
  name?: string;
  install: boolean;
  acceptPermissions?: boolean;
  keepPermissions?: boolean;
  /** `--seed-opts` (true) or `--no-seed-opts` (false); unset leaves the default to addPackage. */
  seedOpts?: boolean;
  /** A worker package already on disk, declared by path instead of installed. */
  path?: string;
}

function report(kind: PackageKind, result: AddPackageResult): void {
  if (!result.ok) {
    process.stderr.write(`${theme.warn('error')}: ${result.message}\n`);
    for (const error of result.errors ?? []) process.stderr.write(`  ${error}\n`);
    process.exitCode = 1;
    return;
  }

  const section = kind === 'app' ? 'spec.apps' : 'spec.workers';
  const stack =
    result.stackFile === 'added'
      ? `added under ${theme.key(section)}`
      : result.stackFile === 'exists'
        ? 'already listed (left as is)'
        : `could not be updated; add it under ${theme.key(section)} yourself`;

  let out =
    `${tick} ${result.stackFile === 'exists' ? 'Updated' : 'Added'} ${kind} ${theme.label(result.instanceName!)} ${arrow} ${theme.value(result.reference!)}\n` +
    (result.installed
      ? `  ${theme.muted('package.json')} dependency ${theme.value(result.packageName!)}${result.commit ? theme.muted(` pinned to commit ${result.commit.slice(0, 12)}`) : ''}\n`
      : result.declaredByPath
        ? `  ${theme.muted('package.json')} not changed (referenced by path, not installed)\n`
        : `  ${theme.muted('package.json')} not changed (--no-install)\n`) +
    `  ${theme.muted('mdk.yaml')} ${stack}\n` +
    (result.grant ? grantLine(result.grant) : '') +
    (result.credential
      ? 'error' in result.credential
        ? `  ${theme.warn('note')}: no credential yet (${result.credential.error}); \`mdk run\` creates it\n`
        : `  ${theme.muted('credential')} ${theme.value(result.credential.file)} ${theme.muted(result.credential.created ? '(new, private to this instance)' : '(kept)')}\n`
      : '');
  if (result.grant?.written && result.grant.action !== 'none') {
    out += `  ${theme.muted('policy')} a running Kernel picks it up on ${theme.cmd('mdk rbac apply')} or its next start\n`;
  }
  const seeded = result.exampleDeviceOpts && 'keys' in result.exampleDeviceOpts ? result.exampleDeviceOpts : undefined;
  const blanked = seeded?.blanked ? seeded : undefined;
  if (result.needsDeviceOpts) {
    out +=
      `  ${theme.warn('note')}: this worker has no mock; fill in ${theme.key('config.devices[].opts')} for your hardware` +
      (blanked
        ? ` — its ${theme.value(SMOKE_CONFIG_FILE)} names ${blanked.keys.join(', ')}, written as ` +
          `${theme.value('null')} for you to set.\n`
        : '.\n');
  } else if (blanked) {
    // A package that ships a mock but whose example sets no numeric port: the
    // entry cannot be aimed at the mock, so it is blanked like a no-mock one
    // and still needs filling in. Without this it would get no note at all.
    out +=
      `  ${theme.warn('note')}: ${theme.key('config.devices[].opts')} was written as the keys its ` +
      `${theme.value(SMOKE_CONFIG_FILE)} names (${blanked.keys.join(', ')}) with ${theme.value('null')} values: ` +
      `the example sets no port for the CLI to redirect, so it could not be aimed at the bundled mock.\n` +
      `  ${theme.muted('  ')}Fill them in before ${theme.cmd('mdk run')}.\n`;
  }
  if (seeded && !seeded.blanked) {
    out +=
      `  ${theme.warn('note')}: ${theme.key('config.devices[].opts')} was seeded from the package's own ` +
      `${theme.value(SMOKE_CONFIG_FILE)} (${seeded.keys.join(', ')}), so it runs against the bundled mock.\n` +
      `  ${theme.muted('  ')}Those are the example's values — replace them before pointing this worker at hardware.\n`;
  }
  if (result.exampleDeviceOpts && 'error' in result.exampleDeviceOpts) {
    out +=
      `  ${theme.warn('note')}: could not read the package's ${theme.value(SMOKE_CONFIG_FILE)} ` +
      `(${result.exampleDeviceOpts.error}); ${theme.key('config.devices[].opts')} was left as a placeholder.\n`;
  }
  if (result.seedSkipped) {
    out +=
      `  ${theme.warn('note')}: the package ships a ${theme.value(SMOKE_CONFIG_FILE)}, which was not run: it is that package's code. ` +
      `Read it, then re-add with ${theme.cmd('--seed-opts')} to seed ${theme.key('config.devices[].opts')} from it.\n`;
  }
  if (result.seededPollIntervalMs !== undefined) {
    out +=
      `  ${theme.warn('note')}: the contract sets no sweep interval, so ${theme.key('config.telemetryPollIntervalMs')} ` +
      `was seeded at ${theme.value(String(result.seededPollIntervalMs))}; without one this worker stores no telemetry.\n` +
      `  ${theme.muted('  ')}Tune it to what the device tolerates, or set it to ${theme.value('null')} to turn polling off.\n`;
  }
  out += `\n${theme.label('Next steps')}\n  ${theme.muted('1.')} Run it: ${theme.cmd('mdk run')} ${theme.muted(`(or \`mdk run ${kind} ${result.instanceName}\`)`)}\n`;
  process.stdout.write(out);
}

const SOURCE_HELP =
  'An npm package (@scope/pkg, pkg@1.2.3, @scope/pkg/<subdir>) or GitHub repo ' +
  '(github:owner/repo#ref, owner/repo, https://github.com/owner/repo).';

const EXAMPLES: Record<PackageKind, string[]> = {
  app: ['mdk add app @your-org/mdk-app-ops-center', 'mdk add app github:me/my-app#v0.2.0 --name ops'],
  worker: [
    'mdk add worker @your-org/mdk-worker-rig@^1',
    'mdk add worker https://github.com/me/rig-worker',
    'mdk add worker --path ../my-miner-worker',
  ],
};

function register(add: Command, kind: PackageKind): void {
  const section = kind === 'app' ? 'spec.apps' : 'spec.workers';
  const cmd = add
    .command(kind)
    .argument(kind === 'worker' ? '[source]' : '<source>', SOURCE_HELP)
    .summary(`Install ${kind === 'app' ? 'an app' : 'a worker'} from npm or GitHub`)
    .description(
      `Install ${kind === 'app' ? 'an app' : 'a worker'} from npm or GitHub (npm records it in package.json), ` +
        `check it with the same rules as \`mdk validate ${kind}\`, then add it to mdk.yaml under ${section}. ` +
        'Install scripts do not run, and the exact version is recorded: for a GitHub source, the commit it resolved to. A refused package leaves mdk.yaml and package.json unchanged.' +
        (kind === 'app'
          ? ' The app runs as service account app:<name>; install writes a role in spec.rbac granting it exactly the Kernel access its mdk-app.yaml requests.'
          : ` One file of the package can run: its ${SMOKE_CONFIG_FILE}, in a separate time-bounded process with a minimal ` +
            'environment, to seed config.devices[].opts with the device settings the package itself documents. It runs for a ' +
            'first-party catalog worker and a --path package; for any other package only with --seed-opts. --no-seed-opts never runs it. ' +
            'With --path <dir> the package is taken from disk instead: mdk.yaml references it by path, npm is not involved, and everything else is the same.'),
    )
    .option('--dir <path>', 'Project directory (the one holding mdk.yaml)', '.')
    .option('--name <name>', `Name for the ${kind} in mdk.yaml (default: derived from the package name)`)
    .option('--no-install', 'Skip `npm install`: the npm package must already be installed (not for GitHub sources)');
  if (kind === 'app') {
    cmd
      .option('--accept-permissions', "If the app's requested Kernel access changed, replace its role in spec.rbac with the new request")
      .option('--keep-permissions', "If the app's requested Kernel access changed, keep its role in spec.rbac as it is");
  } else {
    cmd
      .option(
        '--path <dir>',
        'Declare a Worker package already on disk instead of installing one: mdk.yaml references it by path and npm is not involved',
      )
      .option(
        '--seed-opts',
        "Run the package's smoke.config.js to seed config.devices[].opts, even for a third-party npm or GitHub package (it runs that package's code)",
      )
      .option(
        '--no-seed-opts',
        "Don't run the package's smoke.config.js, even for a catalog worker or a --path package",
      );
  }
  cmd
    .addHelpText('after', examples(...EXAMPLES[kind]))
    .action((source: string | undefined, opts: AddOpts) => {
      if (kind === 'worker' && !source && !opts.path) {
        process.stderr.write(`${theme.warn('error')}: give a package source, or --path <dir> for one on disk.\n`);
        process.exitCode = 1;
        return;
      }
      if (source && opts.path) {
        process.stderr.write(`${theme.warn('error')}: give a package source or --path <dir>, not both.\n`);
        process.exitCode = 1;
        return;
      }
      report(
        kind,
        addPackage({
          kind,
          source: source ?? '',
          dir: opts.dir,
          name: opts.name,
          install: opts.install,
          ...(kind === 'app'
            ? { acceptPermissions: opts.acceptPermissions, keepPermissions: opts.keepPermissions }
            : { seedDeviceOpts: opts.seedOpts, ...(opts.path !== undefined ? { path: opts.path } : {}) }),
        }),
      );
    });
}

// Group B — Add
export function registerAdd(program: Command): void {
  const add = program
    .command('add')
    .usage('<command> [options]')
    .summary('Install an app or worker from npm or GitHub')
    .description('Install an app or worker from npm or GitHub and add it to package.json and mdk.yaml.')
    .addHelpText('after', examples(...EXAMPLES.app.slice(0, 1), ...EXAMPLES.worker.slice(0, 1)));
  register(add, 'app');
  register(add, 'worker');
}
