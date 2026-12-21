#!/usr/bin/env tsx
/* oxlint-disable no-console */

/**
 * Fail `npm run fullcheck` and CI's `lint-ui` job on a *new* plain-object lookup
 * whose key is an unbounded string.
 *
 * `obj[key]` on a plain object does not read a property — it walks
 * `Object.prototype`. `constructor`, `toString`, `valueOf` and `__proto__` all
 * resolve there, to a function or to the prototype itself, and every one of
 * them is truthy, so neither `??` nor `||` falls through to the default the
 * code meant to use. The value then travels on as if it were a label, a mode or
 * a colour.
 *
 * MDK is keyed by names it did not choose. A tool name comes from whichever MCP
 * server the operator points the agent at, an argument name comes from the
 * model, and a miner, container, pool or tag name comes back from the fleet. A
 * site that names a unit `constructor` takes a chart down; it is a naming
 * accident, not an attack, and it should not be able to do that. Three sinks of
 * exactly this shape shipped and were fixed for 1.0.0 (A3, A3-bis, C3 of the
 * pre-release review) — this is what stops the fourth.
 *
 * ## Why this is type-aware rather than a grep
 *
 * The review suggested a grep for `acc[` and `MAP[key] ??`. Measured on the
 * tree it was written against, text alone cannot separate the bug from the
 * idiom: `reduce(…, {})` matched 3 sites of which 2 are fixed-key accumulators,
 * and "computed read on a `Record<string, …>`" matched 29 — including the two
 * `Object.hasOwn` helpers that *are* the fix. The discriminator is a type
 * question: is the key a closed union of string literals (`'sm' | 'md'`, which
 * the compiler already bounds), or a bare `string`, which can be anything?
 *
 * ## The rule
 *
 * An element-access *read* `obj[key]` is a finding when
 *   - `key`'s type is unbounded — bare `string`, `any`, or a union carrying
 *     one; see `isUnboundedKey`, which also lists the three shapes left out,
 *   - `obj`'s type is an object type with a prototype to walk, once optional
 *     chaining is seen through and a union of object types is taken member by
 *     member, and is not an array or a tuple,
 *   - and it really is a read, which is everything except a plain `obj[key] = …`
 *     and `delete obj[key]`. `+=`, `||=` and `??=` read the old value before
 *     writing it, and `>=` is not an assignment at all.
 *
 * Two forms are recognised as already safe, because they are the two fixes this
 * repo chose for the sinks above:
 *   - an `Object.hasOwn(obj, key)` / `hasOwnProperty.call(obj, key)` check in a
 *     position that *controls* the read — see `hasOwnGuardInScope`;
 *   - a `const` binding, or a reduce callback's *first* parameter, initialised
 *     with exactly `Object.create(null)` — the two `_reduce` seeds in the
 *     power-mode timeline helper. First parameter only: the seed reaches the
 *     accumulator and says nothing about the row beside it.
 *
 * Both drop out on their own, with no entry in any allowlist. That is the
 * evidence the rule describes the house idiom rather than a shape picked to fit.
 *
 * ## What this does not cover
 *
 * **Writes.** `obj[key] = v` is skipped, which is right for a rule about
 * reading through a prototype — but the write has a prototype problem of its
 * own: `byName[device.name] = meta` with a device named `__proto__` replaces
 * `byName`'s prototype instead of adding a key, and later reads of other names
 * inherit from whatever was assigned. A green run here says nothing about that.
 *
 * **Whether the guard proves anything.** `hasOwnGuardInScope` asks where an
 * own-property check sits, not what it establishes, and it matches on text — so
 * a comment quoting `Object.hasOwn(map, key)` beside a bare `map[key]` still
 * suppresses the finding. Writing that comment is a decision, not an accident,
 * and it is visible in the diff a reviewer reads.
 *
 * **A moved or renamed lookup.** Entries are keyed by path and expression text,
 * so moving a file or renaming a variable in a baselined expression reads as a
 * removal plus an addition, and the monotonicity gate fails on the addition.
 * That is the intended price — fix those lookups in the PR that moves them —
 * and it is written down in `ui/docs/CONTRIBUTING.md` so it is not a surprise.
 *
 * ## The baseline
 *
 * 45 lookups predate the guard — 40 distinct expressions, five of which appear
 * twice in their own file. They are recorded in `object-lookup-baseline.json`
 * and reported as debt, exactly as
 * `react-devkit/scripts/usage-proptable-baseline.json` records the USAGE prop
 * tables: a lookup *not* in the baseline fails the check. The baseline only
 * shrinks, and `check-object-lookup-baseline-monotonic.mjs` is what enforces
 * that — this check alone would accept a baseline the same PR had just grown.
 *
 * Specs, `test-utils` and `*.example.tsx` are exempt: a test proving
 * `constructor` is handled has to perform the lookup to prove it.
 *
 * Usage — after `npm run build`, which `requireBuiltPackages` enforces:
 *   npm run check:object-lookups
 *   npm run check:object-lookups -- --update-baseline   # drop entries a fix has cleared
 *   npm run check:object-lookups -- --no-baseline       # every finding is an error
 *
 * `--update-baseline` is not an escape hatch for a new lookup. It rewrites the
 * file from the tree, and the monotonicity gate then fails the PR for the entry
 * it added. Its use is the other direction: after clearing a lookup, to drop
 * the entry that no longer matches anything.
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { Node, Project, SyntaxKind, VariableDeclarationKind } from 'ts-morph'
import type { ElementAccessExpression, Node as TsNode, SourceFile, Type } from 'ts-morph'

/* `fileURLToPath`, not `URL.pathname`: a pathname keeps percent encoding, so a
 * checkout under `/Users/Jane Doe/mdk` would not resolve. */
const UI_ROOT = fileURLToPath(new URL('..', import.meta.url))
const PACKAGES_DIR = path.join(UI_ROOT, 'packages')
const BASELINE_PATH = fileURLToPath(new URL('object-lookup-baseline.json', import.meta.url))

const BASELINE_DESCRIPTION =
  'Plain-object lookups `obj[key]` where `key` is an unbounded string, which therefore read ' +
  'through `Object.prototype` for a key like `constructor`, `toString`, `valueOf` or ' +
  '`__proto__`. These predate the guard and are debt, not approval: each is either keyed by a ' +
  'vocabulary the code owns (safe, but unproven) or by a name the fleet, an MCP server or a ' +
  'model supplies (a bug waiting for the name). Clear one with `Object.hasOwn` before the read, ' +
  'or by seeding the object with `Object.create(null)`. A lookup NOT in this list fails CI. ' +
  'Only `--update-baseline` writes this file; a PR that grows it MUST fail.'

const args = new Set(process.argv.slice(2))
const updateBaseline = args.has('--update-baseline')
const ignoreBaseline = args.has('--no-baseline')

type Finding = { file: string; line: number; text: string }

/** The key a baseline entry is matched on — the file and the expression, never the line. */
const keyOf = (f: Finding) => `${f.file} — ${f.text}`

/** A test file or a catalog example, wherever the package keeps it. */
const isExempt = (relPath: string) =>
  /(^|\/)(specs|__tests__|test-utils)\//.test(relPath) ||
  /\.(test|spec)\.[jt]sx?$/.test(relPath) ||
  /\.example\.[jt]sx?$/.test(relPath)

const escapeRe = (s: string) => s.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

/** Does a statement end the current path, so the code after it is the guarded branch? */
const terminates = (statement: TsNode): boolean =>
  statement
    .forEachChildAsArray()
    .concat(statement)
    .some(
      (child) =>
        Node.isReturnStatement(child) ||
        Node.isThrowStatement(child) ||
        Node.isContinueStatement(child) ||
        Node.isBreakStatement(child) ||
        (Node.isBlock(child) && child.getStatements().some(terminates)),
    )

/**
 * Is this access guarded by an own-property check on the same object and key?
 *
 * Only a check in a *controlling* position counts — one the read actually
 * depends on:
 *   - the condition of an enclosing `if`, or of an enclosing ternary;
 *   - the left side of an enclosing `&&` / `||` / `??`, with the read on the right;
 *   - an earlier `if` in the same block whose branch returns or throws, which is
 *     the early-return form `ownLabel` and `ownString` use.
 *
 * Not the text of the enclosing function, which is what this did first. Review
 * showed what that costs: inside a component the outermost enclosing function is
 * the whole component, so one guarded `MAP[key]` in a `useMemo` excused every
 * bare `MAP[key]` beside it, and
 *
 *   if (flag) return Object.hasOwn(MAP, key)
 *   return MAP[key] ?? 'fallback'
 *
 * passed with the guard on a path the read never takes. This is still textual
 * rather than a flow analysis — it asks where the check sits, not what it
 * proves — but a check that does not control the read no longer counts.
 */
function hasOwnGuardInScope(node: ElementAccessExpression, objText: string, keyText: string) {
  const guard = new RegExp(
    String.raw`(Object\.hasOwn|hasOwnProperty\.call)\(\s*${escapeRe(objText)}\s*,\s*${escapeRe(keyText)}\s*\)`,
  )
  const controls: string[] = []

  for (let cur: TsNode | undefined = node; cur; cur = cur.getParent()) {
    const parent = cur.getParent()
    if (!parent) break
    if (Node.isIfStatement(parent) && parent.getExpression() !== cur) {
      controls.push(parent.getExpression().getText())
    }
    if (Node.isConditionalExpression(parent) && parent.getCondition() !== cur) {
      controls.push(parent.getCondition().getText())
    }
    if (Node.isBinaryExpression(parent) && parent.getRight() === cur) {
      if (['&&', '||', '??'].includes(parent.getOperatorToken().getText())) {
        controls.push(parent.getLeft().getText())
      }
    }
    /* An early return earlier in the same block: `if (!hasOwn) return` then the
     * read. The branch must leave, or the guard is just a statement nearby. */
    if (Node.isBlock(parent) || Node.isSourceFile(parent)) {
      for (const statement of parent.getStatements()) {
        if (statement === cur) break
        if (Node.isIfStatement(statement) && terminates(statement.getThenStatement())) {
          controls.push(statement.getExpression().getText())
        }
      }
    }
  }

  return controls.some((text) => guard.test(text))
}

/**
 * Is this expression exactly `Object.create(null)`, allowing one `as` cast?
 *
 * Exactly, not "the text contains it". Review showed what substring matching
 * waved through: `{ ...Object.create(null), ...src }` spreads onto a fresh
 * plain object and has `Object.prototype`, and
 * `cond ? Object.create(null) : {}` has it half the time. Both passed.
 */
function isNullProtoExpression(expression: TsNode | undefined): boolean {
  if (!expression) return false
  const bare = Node.isAsExpression(expression) ? expression.getExpression() : expression
  if (!Node.isCallExpression(bare)) return false
  if (bare.getExpression().getText() !== 'Object.create') return false
  const [argument, ...rest] = bare.getArguments()
  return rest.length === 0 && argument?.getKind() === SyntaxKind.NullKeyword
}

/** Is the object a null-prototype one — a `Object.create(null)` binding, or a seed of that shape? */
function isNullPrototype(node: ElementAccessExpression) {
  const obj = node.getExpression()
  if (!Node.isIdentifier(obj)) return false
  const decl = obj.getSymbol()?.getDeclarations()?.[0]
  if (!decl) return false

  /* `const` only: a `let` can be reassigned to a plain object after the seed,
   * and only the first declaration is read here. */
  if (Node.isVariableDeclaration(decl)) {
    return (
      decl.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const &&
      isNullProtoExpression(decl.getInitializer())
    )
  }

  /* A reduce accumulator: the FIRST parameter of a callback whose call's last
   * argument is the seed — `_reduce(data, (acc, entry) => …, Object.create(null))`.
   * First parameter only: the seed reaches `acc`, and nothing about it says
   * anything of `entry`, which is a row of whatever was passed in. */
  if (Node.isParameterDeclaration(decl)) {
    const fn = decl.getParent()
    if (!fn || !Node.isFunctionLikeDeclaration(fn)) return false
    if (fn.getParameters()[0] !== decl) return false
    const call = fn.getParent()
    if (!call || !Node.isCallExpression(call)) return false
    const seed = call.getArguments().at(-1)
    /* The callback itself must not be the last argument, or a seedless
     * `arr.reduce(fn)` would read its own text and match nothing meaningful. */
    if (!seed || seed === fn) return false
    return isNullProtoExpression(seed)
  }
  return false
}

/**
 * Can this key be any string at all, `constructor` among them?
 *
 * Bare `string`, `any`, or a union with a bare `string` in it. A string literal
 * and a union of them are *not* `isString()` — TypeScript gives each its own
 * flag — so `MAP[size]` with `size: 'sm' | 'md'` drops out even when `MAP` is a
 * `Record<string, …>`. That is the whole discriminator: the compiler has
 * already closed that key set, and an unbounded `string` has not been.
 *
 * `any` is here because it is what a parsed MCP tool argument or model payload
 * usually is — the most unbounded key there is, and the one the rule would look
 * silliest for missing. There are no `any`-keyed lookups on the tree today, so
 * this costs nothing now and is about the next one.
 *
 * Three shapes are deliberately left out, each pinned by a self-test case so
 * the choice is recorded rather than accidental:
 *   - a template-literal type (`` `${number}-${number}` ``) — its shape rules
 *     out `constructor`, and the three on the tree are cache keys of that form;
 *   - a type parameter (`K extends string`) — the caller bounds it, and a
 *     generic helper is not the place this bug lives;
 *   - a branded `string & { … }` — the brand means a validator has already run.
 * If one of those ever carries a fleet name, this is the comment to revisit.
 */
function isUnboundedKey(keyType: Type): boolean {
  if (keyType.isAny() || keyType.isString()) return true
  return keyType.isUnion() && keyType.getUnionTypes().some((member) => member.isString())
}

/**
 * Is this access a write target or a `delete`, rather than a read?
 *
 * Only a plain `=` never reads. `+=`, `||=` and `??=` read the old value first
 * — `bag[key] ??= []` on a plain object keyed `constructor` reads the `Object`
 * function, finds it non-nullish, and never creates the array — and `>=`, `<=`
 * are comparisons, not assignments at all. An earlier `op.endsWith('=')` with
 * an exclusion list for `==`/`===`/`!=`/`!==` treated every one of those as a
 * write and skipped them. The same `+=` blind spot was found in review on
 * `check-html-sinks.mjs`; this is its twin.
 */
function isNotARead(node: ElementAccessExpression) {
  const parent = node.getParent()
  if (Node.isDeleteExpression(parent)) return true
  if (Node.isBinaryExpression(parent) && parent.getLeft() === node) {
    return parent.getOperatorToken().getText() === '='
  }
  return false
}

function findingsIn(sourceFile: SourceFile, relPath: string): Finding[] {
  const found: Finding[] = []

  sourceFile.forEachDescendant((node) => {
    if (!Node.isElementAccessExpression(node)) return
    const keyNode = node.getArgumentExpression()
    if (!keyNode) return
    if (isNotARead(node)) return

    let keyType
    let objType
    try {
      keyType = keyNode.getType()
      objType = node.getExpression().getType()
    } catch {
      /* An unresolvable type is not evidence of a lookup. */
      return
    }

    if (!isUnboundedKey(keyType)) return

    /* `getNonNullableType`, so `process?.env?.[key]` is read as the lookup it
     * is: optional chaining makes the type `T | undefined`, which is a union
     * and therefore not an object type at all. */
    const target = objType.getNonNullableType()
    /* A union of object types is still every one of those objects — a parameter
     * typed `Record<string, string> | Record<string, number>` has a prototype
     * whichever side it is, and `isObject()` is false for the union itself. So
     * ask each member. */
    const members = target.isUnion() ? target.getUnionTypes() : [target]
    if (members.length === 0) return
    /* An array or a tuple is keyed by position. A string key on one is a
     * mistake of a different kind, and the type checker already reports it;
     * neither of this check's two fixes is the answer there. */
    if (members.some((member) => member.isArray() || member.isTuple())) return
    /* Anything with a prototype to walk. Deliberately *not* narrowed to types
     * carrying a string index signature: the inline `{ asc, desc }[sortOrder as
     * string]` in the data-table header has none, and is the same read. TypeScript
     * normally refuses that, so it only appears where a cast removed the
     * objection — exactly when a reviewer should see it. */
    if (!members.every((member) => member.isObject())) return

    if (isNullPrototype(node)) return
    if (hasOwnGuardInScope(node, node.getExpression().getText(), keyNode.getText())) return

    /* One line, and short enough to read in a baseline diff. An inline object
     * literal is the long case; the ellipsis says so rather than ending mid-word. */
    const source = node.getText().replaceAll(/\s+/g, ' ').trim()
    found.push({
      file: relPath,
      line: node.getStartLineNumber(),
      text: source.length > 80 ? `${source.slice(0, 79).trimEnd()}…` : source,
    })
  })

  return found
}

/**
 * Cases the rule must flag, and cases it must not.
 *
 * Run before every scan, because a guard that silently stops matching is worse
 * than no guard: it reports a clean tree either way. The last two are the forms
 * the repo's own fixes take — if either starts being reported, the check is
 * telling people to undo a fix.
 */
const SELF_TEST_SOURCE = `
type Size = 'sm' | 'md'
declare const key: string
declare const size: Size
declare const index: number
declare const list: string[]
declare const lookup: Map<string, string>
declare const maybeMap: Record<string, string> | undefined
declare const eitherMap: Record<string, string> | Record<string, number>
declare const rows: Record<string, number>[]
declare const anyKey: any
declare const looseKey: string | number
declare const cacheKey: \`\${number}-\${number}\`
declare const brandedKey: string & { readonly __brand: unique symbol }
declare const src: Record<string, string>
declare const flag: boolean
const SIZES: Record<Size, number> = { sm: 1, md: 2 }
const MAP: Record<string, string | undefined> = { a: 'b' }

export const flagMap = MAP[key]                                  // FLAG
export const flagNested = { v: MAP[key] }                        // FLAG
export const flagOptionalChain = maybeMap?.[key]                 // FLAG
export const flagUnionOfObjects = eitherMap[key]                 // FLAG
export const flagInlineLiteral = { asc: 1, desc: 2 }[key]        // FLAG
export const flagComparison = MAP[key] !== undefined             // FLAG
export function flagCompoundAssign() { MAP[key] += 'x' }         // FLAG
export function flagLogicalAssign() { MAP[key] ??= 'x' }         // FLAG
export const flagGreaterEqual = MAP[key] >= 'a'                  // FLAG
export const okUnionKey = SIZES[size]
export const okUnionKeyOnRecord = MAP[size]
export const okLiteralKey = MAP['a']
export const okArray = list[index]
export const okArrayStringKey = list[key]
export const okPrimitive = key[key]
export const okAny = (JSON.parse('{}') as any)[key]
export const okMap = lookup.get(key)
export const okIn = key in MAP
export function okWrite() { MAP[key] = 'x' }
export function okDelete() { delete MAP[key] }
export function okHasOwn() {
  if (!Object.hasOwn(MAP, key)) return undefined
  return MAP[key]
}
export function okNullProto() {
  const bag = Object.create(null) as Record<string, string>
  return bag[key]
}

// Key shapes. \`any\` and a union carrying a bare \`string\` are unbounded; the other
// three are bounded enough that flagging them would be noise. See isUnboundedKey.
export const flagAnyKey = MAP[anyKey]                            // FLAG
export const flagLooseKey = MAP[looseKey]                        // FLAG
export const okTemplateLiteralKey = MAP[cacheKey]
export const okBrandedKey = MAP[brandedKey]
export function okGenericKey<K extends string>(map: Record<K, string>, k: K) {
  return map[k]
}

// A guard that does not control the read. Each of these passed before review.
export function flagGuardOnAnotherPath() {
  if (flag) return Object.hasOwn(MAP, key)
  return MAP[key] ?? 'fallback'                                  // FLAG
}
export function flagGuardInASiblingScope() {
  const guarded = Object.hasOwn(MAP, key) ? MAP[key] : undefined
  const bare = MAP[key]                                          // FLAG
  return [guarded, bare]
}
export function okGuardInTernary() {
  return Object.hasOwn(MAP, key) ? MAP[key] : 'fallback'
}
export function okGuardInAnd() {
  return Object.hasOwn(MAP, key) && MAP[key]
}
export function okGuardInIfBranch() {
  if (Object.hasOwn(MAP, key)) {
    return MAP[key]
  }
  return 'fallback'
}
export function flagGuardWithoutEarlyReturn() {
  if (Object.hasOwn(MAP, key)) {
    // checked, and then not acted on: the read below runs either way
  }
  return MAP[key]                                                // FLAG
}

// Seeds that only *mention* Object.create(null). Each of these passed before review.
export function flagSpreadOntoPlainObject() {
  const labels = { ...Object.create(null), ...src } as Record<string, string>
  return labels[key]                                             // FLAG
}
export function flagConditionalSeed() {
  const bag = (flag ? Object.create(null) : {}) as Record<string, string>
  return bag[key]                                                // FLAG
}
export function flagReassignedSeed() {
  let bag = Object.create(null) as Record<string, string>
  bag = { ...src }
  return bag[key]                                                // FLAG
}
export const okAccumulatorOnly = rows.reduce(
  (acc: Record<string, number>, row: Record<string, number>) => {
    const carried = acc[key]
    const incoming = row[key]                                    // FLAG
    return { ...acc, [key]: carried + incoming }
  },
  Object.create(null) as Record<string, number>,
)
`

function selfTest() {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { strict: true, target: 9 /* ES2022 */ },
  })
  const sourceFile = project.createSourceFile('self-test.ts', SELF_TEST_SOURCE)

  const lines = SELF_TEST_SOURCE.split('\n')
  const lineText = (lineNo: number) => lines[lineNo - 1]?.trim() ?? ''
  const expected = new Set(
    lines.map((text, i) => (text.includes('// FLAG') ? i + 1 : 0)).filter(Boolean),
  )
  const actual = new Set(findingsIn(sourceFile, 'self-test.ts').map((f) => f.line))

  const failures = [
    ...[...expected].filter((n) => !actual.has(n)).map((n) => `missed:         ${lineText(n)}`),
    ...[...actual].filter((n) => !expected.has(n)).map((n) => `false positive: ${lineText(n)}`),
  ]

  if (failures.length > 0) {
    console.error(
      '✖ check-object-lookups self-test failed — the rule is not matching what it claims:',
    )
    for (const failure of failures) console.error(`  ${failure}`)
    process.exit(2)
  }
}

/**
 * Refuse to run on an unbuilt workspace.
 *
 * A package imports its siblings by name, and `exports.types` points at
 * `dist/*.d.ts` — so with no `dist`, every cross-package type resolves to `any`
 * and the key types this rule turns on are simply absent. The check then finds
 * *fewer* lookups and says so cheerfully. Review caught it: with
 * `ui-foundation/dist` removed, `rolePermissions[selectedRole]` in
 * `manage-user-modal.tsx` disappears (`selectedRole` comes from a
 * `SettingsUser` in ui-foundation), the run reports it as a baseline entry that
 * no longer exists, and suggests `--update-baseline` — which would delete a
 * real entry and fail `lint-ui` for the next person, in a file they never
 * touched.
 *
 * CI never hits this, because turbo's `lint` task `dependsOn: ["^build"]`. A
 * contributor running the check directly does, so it fails loudly instead.
 * Exit 2, like the self-test: the guard could not run, which is not the same as
 * the tree being clean.
 */
function requireBuiltPackages() {
  const unbuilt = fs
    .readdirSync(PACKAGES_DIR)
    .sort()
    .filter((pkg) => fs.existsSync(path.join(PACKAGES_DIR, pkg, 'src')))
    .filter((pkg) => {
      const dist = path.join(PACKAGES_DIR, pkg, 'dist')
      if (!fs.existsSync(dist)) return true
      return !fs.readdirSync(dist, { recursive: true }).some((f) => String(f).endsWith('.d.ts'))
    })

  if (unbuilt.length === 0) return

  console.error('✖ check-object-lookups needs the workspace built — no `dist/*.d.ts` in:\n')
  for (const pkg of unbuilt) console.error(`  packages/${pkg}`)
  console.error(
    '\n  Cross-package types resolve through each package’s `dist/*.d.ts`, so on an unbuilt\n' +
      '  tree they are `any` and this check silently finds fewer lookups than exist.\n' +
      '\n  Run `npm run build` first. (CI does: turbo’s `lint` task depends on `^build`.)\n',
  )
  process.exit(2)
}

function scan(): Finding[] {
  const findings: Finding[] = []

  for (const pkg of fs.readdirSync(PACKAGES_DIR).sort()) {
    const tsconfig = path.join(PACKAGES_DIR, pkg, 'tsconfig.json')
    if (!fs.existsSync(tsconfig)) continue

    const project = new Project({ tsConfigFilePath: tsconfig })
    for (const sourceFile of project.getSourceFiles()) {
      const relPath = path.relative(UI_ROOT, sourceFile.getFilePath())
      // A package's tsconfig can reach outside its own src; only ours is ours to fix.
      if (!relPath.startsWith(`packages${path.sep}${pkg}${path.sep}src`)) continue
      if (relPath.includes(`${path.sep}dist${path.sep}`)) continue
      if (isExempt(relPath)) continue
      findings.push(...findingsIn(sourceFile, relPath.replaceAll(path.sep, '/')))
    }
  }

  return findings
}

/**
 * One entry per occurrence: `file — text`, and `… #2`, `… #3` for the second
 * and later copies of an identical lookup in the same file.
 *
 * Not a `(×n)` count on a single entry, which was the first shape and was
 * wrong in both directions. Fixing one of the two `TEXT_FOR_CODE[error]` reads
 * would have turned `… (×2)` into an unsuffixed entry the baseline does not
 * hold — so a change that *reduced* the debt would have failed CI as a new
 * finding. Per-occurrence entries make a partial fix a plain removal (`#2`
 * disappears, the unsuffixed one still matches), and growth to a third copy a
 * plain addition (`#3` appears), which is also what makes a set comparison
 * against the PR base correct — see check-object-lookup-baseline-monotonic.mjs.
 *
 * Findings arrive in traversal order, so the numbering follows the file.
 */
function toEntries(findings: Finding[]): string[] {
  const seen = new Map<string, number>()
  return findings
    .map((finding) => {
      const key = keyOf(finding)
      const nth = (seen.get(key) ?? 0) + 1
      seen.set(key, nth)
      return nth === 1 ? key : `${key} #${nth}`
    })
    .sort((a, b) => a.localeCompare(b))
}

/** The same numbering, as a lookup from entry back to the finding that produced it. */
function byEntry(findings: Finding[]): Map<string, Finding> {
  const seen = new Map<string, number>()
  const out = new Map<string, Finding>()
  for (const finding of findings) {
    const key = keyOf(finding)
    const nth = (seen.get(key) ?? 0) + 1
    seen.set(key, nth)
    out.set(nth === 1 ? key : `${key} #${nth}`, finding)
  }
  return out
}

function loadBaseline(): Set<string> {
  if (!fs.existsSync(BASELINE_PATH)) return new Set()
  const parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
  return new Set<string>(parsed.violations ?? [])
}

selfTest()
requireBuiltPackages()

const findings = scan()
const entries = toEntries(findings)

if (updateBaseline) {
  fs.writeFileSync(
    BASELINE_PATH,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        description: BASELINE_DESCRIPTION,
        violations: entries,
      },
      null,
      2,
    )}\n`,
  )
  const where = path.relative(UI_ROOT, BASELINE_PATH)
  console.log(`📝 Baseline written: ${entries.length} lookup(s) in ${where}`)
  process.exit(0)
}

const baseline = ignoreBaseline ? new Set<string>() : loadBaseline()
const sources = byEntry(findings)

const fresh = entries.filter((e) => !baseline.has(e))
const debt = entries.filter((e) => baseline.has(e))
const stale = [...baseline].filter((e) => !entries.includes(e))

if (stale.length > 0) {
  console.log(
    `ℹ ${stale.length} baseline entr(ies) no longer exist — run with --update-baseline to drop them:`,
  )
  for (const entry of stale) console.log(`   ${entry}`)
  console.log()
}

if (fresh.length === 0) {
  const baselined = debt.length > 0 ? ` (${debt.length} baselined)` : ''
  console.log(`🧼 No new unguarded object lookups in UI package source${baselined}`)
  process.exit(0)
}

console.error(`✖ ${fresh.length} new plain-object lookup(s) keyed by an unbounded string:\n`)
for (const entry of fresh) {
  const finding = sources.get(entry)
  console.error(finding ? `  ${finding.file}:${finding.line}  ${finding.text}` : `  ${entry}`)
}
console.error(
  '\n  Each key above can be `constructor`, `toString`, `valueOf` or `__proto__`, and every one of\n' +
    '  those resolves on a plain object — to a function or to the prototype, both truthy, so `??`\n' +
    '  and `||` never reach the default. Guard the read with `Object.hasOwn(obj, key)`, or build\n' +
    '  the object with `Object.create(null)`.\n' +
    '\n  Baselining it is not an option: the baseline may only shrink, and CI compares it against\n' +
    '  the PR base, so a run of `--update-baseline` that ADDS an entry fails the monotonicity\n' +
    '  gate instead. That flag is for dropping entries a fix has cleared.\n',
)
process.exit(1)
