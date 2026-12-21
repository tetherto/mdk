import { Option, type Command } from 'commander';
import { existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { checkDependencies, verifyPublished, type DependencyReport } from '../lib/doctor.js';
import { SECURITY_CHECKS, checkSecurity, type SecurityCode, type SecurityReport } from '../lib/doctor-security.js';
import { failureText } from '../lib/flags.js';
import { examples } from '../lib/help.js';
import { useStackFile } from '../lib/spec.js';
import { collectEnvironment, environmentOk, type EnvironmentReport } from '../lib/status.js';
import { theme, tick } from '../lib/theme.js';

const OUTPUT_FORMATS = ['table', 'json', 'yaml'];

/** Same code `mdk status` exits with for the environment checks the two commands share. */
const EXIT_ENVIRONMENT = 4;

/** The `-o json|yaml` contract of `mdk doctor`. */
export interface DoctorReport {
  project: string;
  /** The same checks `mdk status` reports under `environment`. */
  environment: EnvironmentReport;
  dependencies: DependencyReport;
  ok: boolean;
}

/**
 * Checks the project on disk: the environment `mdk run` needs, and the MDK packages the project
 * depends on. It never contacts the stack and writes nothing. `registry` also asks npm whether
 * each installed version is published.
 */
export function collectDoctor(projectDir: string, opts: { registry?: boolean } = {}): DoctorReport {
  const project = resolve(projectDir);
  if (!existsSync(project)) throw new Error(`No such directory: ${project}`);
  const { environment, spec } = collectEnvironment(project);
  const dependencies = checkDependencies(project, spec, opts.registry ? { registry: verifyPublished } : {});
  return { project, environment, dependencies, ok: environmentOk(environment) && dependencies.ok };
}

const count = (n: number, noun: string, plural = `${noun}s`): string => `${n} ${n === 1 ? noun : plural}`;
const line = (ok: boolean, text: string): string => `${ok ? tick : theme.error('✖')} ${text}`;

function renderSecurity({ project, files, checked, findings, notes }: SecurityReport): string {
  const out = ['', `${theme.brand('MDK doctor')}  security`, theme.muted(`${project} (${count(files, 'file')} read)`), ''];
  for (const [code, { passed, looksAt }] of Object.entries(SECURITY_CHECKS)) {
    const found = findings.filter((f) => f.code === code);
    out.push(checked[code as SecurityCode] ? line(found.length === 0, passed) : theme.muted(`— Not checked: no ${looksAt} found`));
    for (const f of found) out.push(`  ${theme.error('error')}: ${f.message} ${theme.muted(`(${f.file})`)}`);
    const note = notes[code as SecurityCode];
    if (note) out.push(theme.muted(`  note: ${note}`));
  }
  out.push('');
  return out.join('\n');
}

function renderTable(report: DoctorReport): string {
  const { environment: env, dependencies: deps } = report;
  const out = [
    '',
    [theme.brand('MDK doctor'), env.spec.stack ? theme.value(env.spec.stack) : theme.muted('(no stack)')].join('  '),
    theme.muted(report.project),
    '',
    line(env.node.ok, `Node v${env.node.version}${env.node.ok ? '' : `: need ${env.node.required}`}`),
    line(env.npm.ok, `npm ${env.npm.version ? `v${env.npm.version}` : 'not found'}${env.npm.ok ? '' : `: need ${env.npm.required}`}`),
    line(env.spec.valid, `${basename(env.spec.path)} ${env.spec.valid ? 'is valid' : env.spec.found ? 'is invalid' : 'is missing'}`),
  ];
  if (env.spec.error) out.push(`  ${theme.muted(env.spec.error.split('\n').join('\n  '))}`);
  // Without a valid spec nothing is declared, so there is nothing to say about declared packages.
  if (env.spec.valid) {
    out.push(
      line(
        env.dependencies.ok,
        env.dependencies.ok
          ? `${count(env.dependencies.checked, 'declared package')} installed`
          : `Declared packages not installed: ${env.dependencies.missing.join(', ')}`,
      ),
    );
  }
  out.push(
    line(
      deps.ok,
      `${count(deps.checked, 'MDK dependency', 'MDK dependencies')} in ${count(deps.manifests.length, 'package.json file')}, ` +
        `checked against MDK ${deps.line}.x (CLI ${deps.cliVersion})`,
    ),
  );
  for (const finding of deps.findings) {
    const level = finding.level === 'error' ? theme.error(finding.level) : theme.warn(finding.level);
    out.push(`  ${level}: ${finding.message} ${theme.muted(`(${finding.manifest})`)}`);
  }
  if (deps.skipped.length) out.push(`  ${theme.muted(`Not checked, versioned on their own: ${deps.skipped.join(', ')}`)}`);
  if (env.pm2.hint) out.push('', theme.muted(`PM2 is not installed; ${env.pm2.hint}`));
  out.push('');
  return out.join('\n');
}

// Group C — Run & manage (read-only inspection commands)
export function registerDoctor(program: Command): void {
  program
    .command('doctor')
    .summary('Check the project and the MDK packages it depends on')
    .description(
      'Check the project on disk: Node, npm, mdk.yaml, that every declared package is installed, and that every ' +
        '@tetherto/mdk-* dependency is a published package in the MAJOR this CLI runs (the MINOR, on 0.x). Lists each ' +
        'one that is not. Never contacts the stack and writes nothing. Exits 4 if an environment check fails, 1 if a ' +
        'dependency does. With --security, runs the security checks instead, which need no mdk.yaml, and exits 1 if one fails. ' +
        'Use the global -o json | yaml for machine-readable output.',
    )
    .addHelpText('after', examples('mdk doctor', 'mdk doctor --registry', 'mdk doctor --security', 'mdk doctor -o json'))
    .option('-d, --dir <path>', 'Project directory containing mdk.yaml', '.')
    .option('-f, --file <path>', 'Check against this spec instead of <dir>/mdk.yaml')
    .option('--registry', 'Also ask the npm registry whether each installed MDK version is published', false)
    .addOption(new Option('--security', 'Run the security checks instead').conflicts('registry'))
    .action((options: { dir: string; file?: string; registry?: boolean; security?: boolean }, cmd: Command) => {
      useStackFile(options.file);
      const output = String(cmd.optsWithGlobals().output ?? 'table');
      if (!OUTPUT_FORMATS.includes(output)) {
        process.stderr.write(
          `${theme.warn('error')}: unknown --output "${output}". Use one of: ${OUTPUT_FORMATS.join(' | ')}.\n`,
        );
        process.exit(2);
      }

      let report: DoctorReport | SecurityReport;
      try {
        report = options.security ? checkSecurity(options.dir) : collectDoctor(options.dir, { registry: options.registry });
      } catch (error) {
        process.stderr.write(`${theme.warn('error')}: ${failureText(error)}\n`);
        process.exit(1);
      }

      if (output === 'json') process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      else if (output === 'yaml') process.stdout.write(toYaml(report));
      else process.stdout.write('environment' in report ? renderTable(report) : renderSecurity(report));

      if ('environment' in report && !environmentOk(report.environment)) process.exitCode = EXIT_ENVIRONMENT;
      else if (!report.ok) process.exitCode = 1;
    });
}
