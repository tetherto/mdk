// Holds the mdk-create-app skill to what `mdk create app` writes: the package
// tree, the package.json / mdk-app.yaml / mdk-plugin.json examples, the UI entry,
// the template placeholders and the command's flags. An agent follows the skill
// instead of reading the CLI, so a scaffold change that leaves the skill behind
// fails here instead of in an agent's app.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { Command } from 'commander';
import { parse as parseYaml } from 'yaml';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanupTmpDirs, makeTmpDir } from '../helpers.js';

vi.mock('../../src/lib/npm.js', () => ({
  installDeps: () => ({ ok: true }),
  installScaffold: () => ({ ok: true, dir: '/does/not/matter' }),
  npmCommand: (args: string[]) => ['npm', args],
  npmNeedsShell: () => false,
}));
// Scaffold as the published CLI does: outside an MDK checkout nothing is linked
// with `file:` paths, which is the form the skill documents.
vi.mock('../../src/lib/checkout.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/checkout.js')>()),
  checkoutRoot: () => undefined,
}));

const { createApp } = await import('../../src/lib/app-scaffold.js');
const { registerCreate } = await import('../../src/commands/create.js');
const { pkg: cliPkg } = await import('../../src/lib/pkg.js');

const CLI_ROOT = resolve(import.meta.dirname, '..', '..');
const SKILL_FILE = resolve(CLI_ROOT, '..', 'mdk-skill', 'src', 'skills', 'mdk-create-app', 'SKILL.md');
const TEMPLATE_DIRS = [join(CLI_ROOT, 'templates', 'app'), join(CLI_ROOT, 'templates', 'app-ui')];

const NAME = 'demo';
const ORG = 'your-org';
const skill = readFileSync(SKILL_FILE, 'utf8');

/** What the skill's examples stand for, in the scaffold below. */
const PLACEHOLDERS: Record<string, string> = {
  '<scope>': ORG,
  '<name>': NAME,
  '<DisplayName>': NAME,
  '<mdk version>': cliPkg.version,
};
const fill = (text: string): string =>
  Object.entries(PLACEHOLDERS).reduce((out, [token, value]) => out.replaceAll(token, value), text);

// Sections are found by their title, not their number, so adding or renumbering a section moves nothing.
const LAYOUT_HEADING = /^#+ .*\bpackage layout\b/im;
const UI_ENTRY_HEADING = /^#+ .*\bUI shell module contract\b/im;

/** The body of the first ```<lang> fence after `marker`. */
function fenceAfter(marker: string | RegExp, lang: string): string {
  const start = typeof marker === 'string' ? skill.indexOf(marker) : skill.search(marker);
  expect(start, `SKILL.md no longer has ${String(marker)}`).toBeGreaterThanOrEqual(0);
  const fence = new RegExp('^[ \\t]*```' + lang + '\\n([\\s\\S]*?)^[ \\t]*```', 'm').exec(skill.slice(start));
  expect(fence, `no \`\`\`${lang} block after ${String(marker)}`).not.toBeNull();
  return fence![1];
}

function walk(dir: string, root = dir, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    out.push(relative(root, path) + (entry.isDirectory() ? '/' : ''));
    if (entry.isDirectory()) walk(path, root, out);
  }
  return out;
}

/**
 * The entries of the package layout tree, as paths relative to the app (`plugin/`,
 * `plugin/lib/client.js`). A line may list several siblings (`data/ hooks/`).
 */
function documentedTree(): string[] {
  const entries: string[] = [];
  const parents: string[] = [];
  for (const line of fenceAfter(LAYOUT_HEADING, 'text').split('\n').slice(1)) {
    const match = /^((?:│ {3}| {4})*)[├└]── (.*)$/.exec(line);
    if (!match) continue;
    const depth = match[1].length / 4;
    const prefix = parents.slice(0, depth).join('');
    const tokens = match[2].split(/\s+#/, 1)[0].trim().split(/\s+/);
    parents[depth] = tokens[0];
    entries.push(...tokens.map((token) => prefix + token));
  }
  return entries;
}

let appPath: string;
let scaffolded: string[];

beforeAll(() => {
  const result = createApp({ name: NAME, org: ORG, parentDir: makeTmpDir(), flat: true, install: false });
  expect(result.ok, result.message).toBe(true);
  appPath = result.appPath!;
  scaffolded = walk(appPath);
});
afterAll(cleanupTmpDirs);

const readScaffold = (file: string): string => readFileSync(join(appPath, file), 'utf8');

/** The stylesheet: the one `ui/` file only `npm run build:ui` writes, which `install: false` skips. */
const builtUi = (): string[] => {
  const css = /cssFileName: '([^']+)'/.exec(readScaffold('ui-src/vite.config.ts'));
  expect(css, 'ui-src/vite.config.ts no longer names the built stylesheet').not.toBeNull();
  return [`ui/${css![1]}.css`];
};

/** A path and the directories above it: `plugin/lib/client.js` also documents `plugin/lib`. */
const withParents = (path: string): string[] =>
  path.split('/').filter(Boolean).map((_, i, parts) => parts.slice(0, i + 1).join('/'));

describe('mdk-create-app skill — package layout', () => {
  it('lists only paths the scaffold writes', () => {
    const built = builtUi();
    const missing = documentedTree().filter((p) => !existsSync(join(appPath, p)) && !built.includes(p));
    expect(missing, 'the SKILL.md package layout lists paths `mdk create app` does not write').toEqual([]);
  });

  it('lists every entry of each directory it expands', () => {
    const documented = new Set(documentedTree().flatMap(withParents));
    // A directory the tree shows without children (controllers/) is summarised; one it opens up must be complete.
    const expanded = new Set(['', ...[...documented].filter((p) => [...documented].some((q) => q.startsWith(`${p}/`)))]);
    const undocumented = [...scaffolded, ...builtUi()]
      .map((p) => p.replace(/\/$/, ''))
      .filter((p) => expanded.has(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''))
      .filter((p) => !documented.has(p));
    expect(undocumented, 'the SKILL.md package layout is missing paths `mdk create app` writes').toEqual([]);
  });
});

describe('mdk-create-app skill — scaffolded file examples', () => {
  it('shows package.json as the scaffold writes it, with every script', () => {
    const example = JSON.parse(fill(fenceAfter('**`package.json`**', 'json'))) as { scripts: Record<string, string> };
    const actual = JSON.parse(readScaffold('package.json')) as { scripts: Record<string, string> };
    expect(actual).toMatchObject(example);
    expect(example.scripts).toEqual(actual.scripts);
  });

  it('shows mdk-app.yaml as the scaffold writes it', () => {
    expect(parseYaml(fill(fenceAfter('**`mdk-app.yaml`**', 'yaml')))).toEqual(parseYaml(readScaffold('mdk-app.yaml')));
  });

  it('shows plugin/mdk-plugin.json as the scaffold writes it, route for route', () => {
    const example = JSON.parse(fill(fenceAfter('**`plugin/mdk-plugin.json`**', 'json'))) as { routes: unknown[] };
    const actual = JSON.parse(readScaffold('plugin/mdk-plugin.json')) as { routes: unknown[] };
    expect(actual).toMatchObject(example);
    expect(example.routes).toHaveLength(actual.routes.length);
  });

  it('shows the UI entry with the imports, default export, routes and panels the scaffold writes', () => {
    const entry = readScaffold('ui-src/index.tsx');
    const lines = fenceAfter(UI_ENTRY_HEADING, 'tsx')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^(import |export default |routes:|panels:)/.test(l));
    expect(lines.some((l) => l.startsWith('export default ')), 'the UI entry example has no default export').toBe(true);
    expect(lines.filter((l) => !entry.includes(l))).toEqual([]);
  });
});

describe('mdk-create-app skill — CLI surface', () => {
  const appOptions = (): string[] => {
    const program = new Command();
    registerCreate(program);
    const app = program.commands.find((c) => c.name() === 'create')!.commands.find((c) => c.name() === 'app')!;
    return app.options.map((o) => o.long!);
  };

  it('names exactly the flags `mdk create app` takes', () => {
    const sentence = /`mdk create app` takes ([\s\S]*?);/.exec(skill);
    expect(sentence, 'SKILL.md no longer lists the flags `mdk create app` takes').not.toBeNull();
    const named = sentence![1].match(/--[a-z-]+/g) ?? [];
    expect([...named].sort()).toEqual(appOptions().sort());
  });

  it('hints only flags `mdk create app` has', () => {
    const hint = /^argument-hint: "(.*)"$/m.exec(skill);
    expect(hint, 'SKILL.md no longer has an argument-hint').not.toBeNull();
    const options = appOptions();
    expect((hint![1].match(/--[a-z-]+/g) ?? []).filter((f) => !options.includes(f))).toEqual([]);
  });

  it('names the placeholders the templates use', () => {
    const paragraph = /Without the CLI, copy the CLI's templates[\s\S]*?\n\n/.exec(skill);
    expect(paragraph, 'SKILL.md no longer says how to copy the templates without the CLI').not.toBeNull();
    const named = (paragraph![0].match(/__[A-Z_*]+__/g) ?? []).map(
      // Every `*`, not just the first: a placeholder may carry more than one.
      (t) => new RegExp(`^${t.replaceAll('*', '[A-Z_]+')}$`),
    );
    const used = new Set(
      TEMPLATE_DIRS.flatMap((dir) => walk(dir).filter((p) => !p.endsWith('/')).map((p) => readFileSync(join(dir, p), 'utf8')))
        .flatMap((text) => text.match(/__[A-Z][A-Z_]*__/g) ?? []),
    );
    expect([...used].filter((t) => !named.some((re) => re.test(t))), 'used by the templates, not named in SKILL.md').toEqual([]);
    expect(named.filter((re) => ![...used].some((t) => re.test(t))).map(String), 'named in SKILL.md, not used').toEqual([]);
  });
});
