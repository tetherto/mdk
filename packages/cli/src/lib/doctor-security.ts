import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isMapping, message } from './app-package.js';
import { resolvePackageDir } from './runtime.js';
import { STACK_FILE, loadStackSpec, stackFilePath } from './spec.js';
import { WORKER_CONTRACT } from './worker-package.js';

const require = createRequire(import.meta.url);

/**
 * The checks behind `mdk doctor --security`. They read mdk.yaml, when there is one, and the files
 * of the project and of every package it declares. Nothing is run and nothing is written.
 */
export const SECURITY_CHECKS = {
  'one-vote': { passed: 'No high command is allowlisted at one vote', looksAt: 'allowlistActions calls or config.writeActions' },
  'no-validator': { passed: 'validateWriteAction is wired wherever write actions are served', looksAt: 'ActionsService instances' },
  'ungated-tool': { passed: 'Every agent tool that writes needs approval', looksAt: 'route tables or MCP plugins' },
  'open-bind': { passed: 'Nothing is bound to every network interface', looksAt: 'files' },
} as const;

export type SecurityCode = keyof typeof SECURITY_CHECKS;

export interface SecurityFinding {
  code: SecurityCode;
  /** Relative to the project. */
  file: string;
  message: string;
}

/** The `-o json|yaml` contract of `mdk doctor --security`. */
export interface SecurityReport {
  project: string;
  /** Files read, mdk.yaml not counted. */
  files: number;
  /** How much each check had to look at. A check at 0 checked nothing, so its lack of findings says nothing. */
  checked: Record<SecurityCode, number>;
  findings: SecurityFinding[];
  /** What a check could not cover, though writes are served: printed under its line, and never a failure. */
  notes: Partial<Record<SecurityCode, string>>;
  ok: boolean;
}

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'test', 'tests']);
const WILDCARD_HOSTS = ['0.0.0.0', '::', '[::]'];
const OPEN_BIND = /\bhost["'`]?\s*(?::|=(?!=))[^,;{}\n]*["'`](?:0\.0\.0\.0|::|\[::\])["'`]/i;
const ONE_VOTE = /\[\s*["'`]([\w.-]+)["'`]\s*,\s*1\s*\]/g;
const ALLOWLIST_CALL = /\ballowlistActions\s*\(/g;
const ACTIONS_SERVICE = /new\s+(?:[\w$]+\.)*ActionsService\s*\(/g;
/** Set to something: ActionsService replaces an empty one with a validator that accepts every write. */
const VALIDATOR = /\bvalidateWriteAction\b(?!["'`]?\s*:\s*(?:null|undefined|false)\b)/;
/** The `@tetherto/mdk-client` methods that change something. */
const KERNEL_WRITE =
  /\b(?:sendCommand(?:Batch)?|pushAction|pushActionsBatch|voteAction|cancelActionsBatch|terminateWorker|applyRbac|(?:upsert|delete)(?:User|ServiceAccount)|rotateSigningKey)\b/;

// ponytail: stands in for a contract command with no riskLevel; drop it once the shipped contracts set one.
const HIGH_BY_NAME = /setupPools|reboot|firmware/i;

const STRING = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;
const STRING_OR_COMMENT = new RegExp(`(${STRING.source})|/\\*[\\s\\S]*?\\*/|//.*`, 'g');

/** Source without its comments; strings are kept whole, so a `//` in a URL is not one. */
const withoutComments = (source: string): string => source.replace(STRING_OR_COMMENT, (_, text?: string) => text ?? '');

/** The text between the parenthesis before `start` and the one that closes it. */
function callArguments(source: string, start: number): string {
  // Brackets inside strings do not count; blanked in place, so positions stay the same.
  const code = source.replace(STRING, (text) => text.replace(/[()[\]{}]/g, ' '));
  let depth = 1;
  let at = start;
  for (; at < code.length; at++) {
    if ('([{'.includes(code[at]!)) depth++;
    else if (')]}'.includes(code[at]!) && --depth === 0) break;
  }
  return source.slice(start, at);
}

/** The arguments of a call when they are written out there, else the whole file, where they may be built. */
function argumentScope(source: string, call: RegExpExecArray): string {
  const args = callArguments(source, call.index + call[0].length);
  const literalList = /^[\s[\],\d]*$/.test(args.replace(STRING, ''));
  const wholeObject = /^\s*\{/.test(args) && !args.includes('...');
  return literalList || wholeObject ? args : source;
}

function parseJson(file: string): Record<string, unknown> {
  try {
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isMapping(json) ? json : {};
  } catch (error) {
    throw new Error(`${file}: ${message(error)}`);
  }
}

const mappings = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter(isMapping) : []);

/** Whether the module `handler` names calls the Kernel to change something. */
// ponytail: all of that one file, so a helper beside a named export counts, but not what it requires; `mdk validate app --smoke` runs the route and sees every Kernel call.
function handlerWrites(manifestFile: string, handler: unknown): boolean {
  if (typeof handler !== 'string') return false;
  try {
    const file = require.resolve(resolve(dirname(manifestFile), handler.split('#')[0]!));
    return KERNEL_WRITE.test(withoutComments(readFileSync(file, 'utf8')));
  } catch {
    return false; // No such handler: the app does not load, and `mdk validate app` names it.
  }
}

/** The tools of a route table or an MCP plugin that skip approval although they write. */
function ungatedTools(file: string): string[] {
  const manifest = parseJson(file);
  // An agent asks for approval unless the tool says it is read-only.
  const routes = mappings(manifest.routes).filter((route) => {
    if (route.safety !== 'read-only') return false;
    const method = isMapping(route.http) ? route.http.method : undefined;
    const reads = /^(get|head|list)$/i.test(String(route.verb ?? method ?? route.method ?? 'get'));
    return !reads || handlerWrites(file, route.handler);
  });
  const tools = mappings(manifest.tools).filter(
    (tool) =>
      isMapping(tool.annotations) &&
      tool.annotations.readOnlyHint === true &&
      (tool.safety === 'write' || handlerWrites(file, tool.handler)),
  );
  return [...routes, ...tools].map((tool) => String(tool.id));
}

export function checkSecurity(projectDir: string): SecurityReport {
  if (!existsSync(projectDir)) throw new Error(`No such directory: ${resolve(projectDir)}`);
  const project = realpathSync(projectDir);
  const specFile = stackFilePath(project);
  // Examples and templates have no mdk.yaml; a spec named with --file must load.
  const spec = specFile !== join(project, STACK_FILE) || existsSync(specFile) ? loadStackSpec(project).spec : null;

  const packages = [...(spec?.workers ?? []), ...(spec?.apps ?? [])].map((entry) => realpathSync(resolvePackageDir(project, entry.package)));
  const files = [
    ...new Set(
      [project, ...packages].flatMap((dir) =>
        globSync('**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx,json,json.example}', { cwd: dir, exclude: (name) => SKIPPED_DIRS.has(name) }).map((file) => join(dir, file)),
      ),
    ),
  ].sort();
  // A wrong --dir must not read as a pass.
  if (!spec && files.length === 0) throw new Error(`Nothing to check in ${project}`);

  const findings: SecurityFinding[] = [];
  const checked = { 'one-vote': 0, 'no-validator': 0, 'ungated-tool': 0, 'open-bind': files.length + (spec ? 1 : 0) };
  const add = (code: SecurityCode, file: string, text: string): void => {
    findings.push({ code, file: relative(project, file).split(sep).join('/'), message: text });
  };

  const host = spec?.gateway.config?.host;
  if (typeof host === 'string' && WILDCARD_HOSTS.includes(host)) {
    add('open-bind', specFile, `spec.gateway.config.host is ${host}. Remove it to listen on localhost only, or name one address.`);
  }

  // Workers can share a command name: the strictest of their contracts counts.
  const declared = new Map<string, boolean>();
  for (const file of files.filter((f) => basename(f) === WORKER_CONTRACT)) {
    const { capabilities } = parseJson(file);
    for (const command of mappings(isMapping(capabilities) ? capabilities.commands : [])) {
      const name = String(command.name);
      const high = command.riskLevel === undefined ? HIGH_BY_NAME.test(name) : command.riskLevel === 'high';
      declared.set(name, high || declared.get(name) === true);
    }
  }
  const isHigh = (command: string): boolean => declared.get(command) ?? HIGH_BY_NAME.test(command);

  // The allowlist a Worker's runtime builds from mdk.yaml, with no allowlistActions call to find.
  const notes: SecurityReport['notes'] = {};
  const writeActionWorkers: string[] = [];
  for (const worker of spec?.workers ?? []) {
    const writeActions = worker.config?.writeActions;
    if (!isMapping(writeActions) || Object.keys(writeActions).length === 0) continue;
    writeActionWorkers.push(worker.name);
    checked['one-vote']++;
    for (const [command, votes] of Object.entries(writeActions)) {
      if (votes === 1 && isHigh(command)) {
        add('one-vote', specFile, `"${command}" is a high command at one vote in worker "${worker.name}" config.writeActions. Require at least 2.`);
      }
    }
  }

  for (const file of files) {
    const name = basename(file);
    const source = withoutComments(readFileSync(file, 'utf8'));
    if (OPEN_BIND.test(source)) add('open-bind', file, 'A host is 0.0.0.0 or ::. Bind to 127.0.0.1, or to one address.');

    if (name === 'mdk-plugin.json' || name === 'mcp-plugin.json') {
      checked['ungated-tool']++;
      for (const id of ungatedTools(file)) {
        add('ungated-tool', file, `"${id}" writes but is marked read-only, so an agent runs it without approval. Mark it as a write.`);
      }
    }

    const oneVote = new Set<string>();
    for (const call of source.matchAll(ALLOWLIST_CALL)) {
      checked['one-vote']++;
      for (const [, command] of argumentScope(source, call).matchAll(ONE_VOTE)) if (isHigh(command!)) oneVote.add(command!);
    }
    for (const command of oneVote) add('one-vote', file, `"${command}" is a high command allowlisted at one vote. Require at least 2.`);

    for (const call of source.matchAll(ACTIONS_SERVICE)) {
      checked['no-validator']++;
      if (!VALIDATOR.test(argumentScope(source, call))) {
        add('no-validator', file, 'ActionsService has no validateWriteAction, so it accepts every write. Pass one.');
      }
    }
  }

  // The ActionsService config.writeActions builds has no validateWriteAction to wire: a WorkerRuntimeV2 Worker has no
  // device client to ask. Say so, so a clean or not-checked line is not read as "nothing serves writes".
  if (writeActionWorkers.length) {
    notes['no-validator'] =
      `config.writeActions on ${writeActionWorkers.map((name) => `"${name}"`).join(', ')} serves writes with no validateWriteAction, ` +
      'as a WorkerRuntimeV2 Worker has no device client to validate with: every device a push matches gets a call.';
  }

  return { project, files: files.length, checked, findings, notes, ok: findings.length === 0 };
}
