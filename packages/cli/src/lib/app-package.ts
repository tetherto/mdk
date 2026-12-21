import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { Script } from 'node:vm';
import { parse as parseYaml } from 'yaml';
import { checkAppUi } from './app-ui-check.js';
import { isInside } from './names.js';
import { mdkRbac } from './rbac.js';

const require = createRequire(import.meta.url);

export const APP_MANIFEST = 'mdk-app.yaml';
/** Where the app runtime looks for the route table, in order: `plugin/` first, then the package root. */
const ROUTE_TABLES = ['plugin/mdk-plugin.json', 'mdk-plugin.json'];
const MANIFEST_KEYS = ['id', 'version', 'displayName', 'description', 'permissions', 'config', 'main'];
const RULE_KEYS = ['resources', 'verbs', 'resourceNames'];
/** npm lifecycle scripts that run on install of a package, not only in its own checkout. */
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];
// The app runtime's own rules (@tetherto/mdk-app-runtime lib/manifest.js): a
// looser pattern here would pass a package the runtime then refuses to start.
export const ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z0-9][a-z0-9-]*)+$/;
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

export interface PermissionRule {
  resources: string[];
  verbs: string[];
  resourceNames?: string[];
}

export interface AppManifest {
  id: string;
  version: string;
  displayName: string;
  permissions?: PermissionRule[];
  config?: Record<string, unknown>;
  main?: string;
}

export interface AppValidation {
  errors: string[];
  /** Problems that do not stop publishing, e.g. a UI build older than `ui-src/`. */
  warnings: string[];
  manifest: AppManifest;
  routes: number;
  /** True when the package ships a UI (`ui/`). */
  ui: boolean;
}

export interface ValidateAppOptions {
  /**
   * Also load `ui/index.js` (in a child process, imports stubbed) to check its
   * exports against the app UI contract. That runs the app's top-level code, so
   * only `mdk validate app` sets it — never an install of someone else's app.
   */
  runUiContract?: boolean;
}

interface RouteTable {
  routes: Array<{
    id: string;
    handler: string;
    description?: unknown;
    permissions?: unknown;
    stream?: unknown;
    path?: unknown;
    schema?: { body?: unknown };
    http?: { path?: unknown; description?: unknown; parameters?: unknown; requestBody?: unknown };
  }>;
}

interface PluginLoader {
  validateManifest(manifest: unknown, label: string): void;
}

interface RouteTableValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

interface SchemaHazard {
  at: string;
  keyword: string;
  detail?: string;
}

interface AppRuntime {
  validateRouteTable(table: unknown, opts?: { strict?: boolean }): RouteTableValidation;
  pathParams(path: unknown): string[];
  findRouteSchemaHazards(route: unknown): SchemaHazard[];
  findHttpSchemaHazards(route: unknown): SchemaHazard[];
  describeSchemaHazards(findings: SchemaHazard[]): string;
  SAFE_FORMATS: readonly string[];
}

interface RouteNormalizer {
  normalizeRoute(route: unknown): { id: string; schema?: unknown };
}

// `ERR_X: /path text` from the schema, labelled with the file like the loader's own errors.
const labelled = (name: string, finding: string): string => {
  const at = finding.indexOf(': ');
  return at < 0 ? `${name}: ${finding}` : `${finding.slice(0, at)}: ${name}: ${finding.slice(at + 2)}`;
};

export const isMapping = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A string with something besides whitespace: the test the reference generator applies to a description. */
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

const isNameList = (value: unknown): boolean =>
  Array.isArray(value) && value.length > 0 && value.every((s) => typeof s === 'string' && s !== '');

export const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function readFile(dir: string, name: string, parse: (text: string) => unknown, errors: string[]): unknown {
  const file = join(dir, name);
  if (!existsSync(file)) {
    errors.push(`${name}: not found`);
    return undefined;
  }
  try {
    return parse(readFileSync(file, 'utf8'));
  } catch (error) {
    errors.push(`${name}: ${message(error)}`);
    return undefined;
  }
}

/** The error loading a CommonJS file would throw at compile time, without running it. */
export function syntaxError(file: string): string | null {
  try {
    new Script(`(function (exports, require, module, __filename, __dirname) {${readFileSync(file, 'utf8')}\n})`, {
      filename: file,
    });
    return null;
  } catch (error) {
    return message(error);
  }
}

function checkUnknownKeys(value: Record<string, unknown>, allowed: string[], at: string, errors: string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) errors.push(`${at}: unknown key "${key}" (allowed: ${allowed.join(', ')})`);
  }
}

function checkRule(rule: unknown, at: string, errors: string[]): void {
  if (!isMapping(rule)) {
    errors.push(`${at} must be a mapping with resources and verbs`);
    return;
  }
  checkUnknownKeys(rule, RULE_KEYS, at, errors);
  for (const key of ['resources', 'verbs']) {
    if (!isNameList(rule[key])) errors.push(`${at}.${key} must be a non-empty list of strings`);
  }
  if (rule.resourceNames !== undefined && !isNameList(rule.resourceNames)) {
    errors.push(`${at}.resourceNames must be a non-empty list of strings`);
  }
}

function checkManifest(manifest: unknown, pkg: unknown, errors: string[]): void {
  if (!isMapping(manifest)) {
    errors.push(`${APP_MANIFEST}: must be a mapping`);
    return;
  }
  checkUnknownKeys(manifest, MANIFEST_KEYS, APP_MANIFEST, errors);

  const { id, version, displayName, permissions, config } = manifest;
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    errors.push(`${APP_MANIFEST}: "id" must be reverse-DNS, e.g. io.tether.demo`);
  }
  if (typeof version !== 'string' || !SEMVER_PATTERN.test(version)) {
    errors.push(`${APP_MANIFEST}: "version" must be a semver string, e.g. 0.1.0`);
  } else if (isMapping(pkg) && version !== pkg.version) {
    errors.push(`${APP_MANIFEST}: "version" ${version} does not match package.json version ${String(pkg.version)}`);
  }
  if (typeof displayName !== 'string' || !displayName.trim()) {
    errors.push(`${APP_MANIFEST}: "displayName" must be a non-empty string`);
  }
  if (manifest.description !== undefined && typeof manifest.description !== 'string') {
    errors.push(`${APP_MANIFEST}: "description" must be a string`);
  }
  // Required, even as `[]`: the Kernel refuses every call an app's role does not
  // allow, so an app that says nothing ships without the access it needs.
  if (permissions === undefined) {
    errors.push(`${APP_MANIFEST}: "permissions" is required: the Kernel access the app needs, as a list of rules ([] for none)`);
  } else {
    if (Array.isArray(permissions)) {
      const before = errors.length;
      permissions.forEach((rule, i) => checkRule(rule, `${APP_MANIFEST}: permissions[${i}]`, errors));
      // Well-formed rules are then held to what install can grant: Kernel resources and their verbs.
      if (errors.length === before) errors.push(...mdkRbac().validateAppPermissions(permissions, `${APP_MANIFEST}: permissions`));
    } else {
      errors.push(`${APP_MANIFEST}: "permissions" must be a list of rules`);
    }
  }
  if (config !== undefined && !isMapping(config)) {
    errors.push(`${APP_MANIFEST}: "config" must be a mapping`);
  }
  if (manifest.main !== undefined && (typeof manifest.main !== 'string' || !manifest.main.trim())) {
    errors.push(`${APP_MANIFEST}: "main" must be a "<file>[#export]" string`);
  }
}

/** `<file>[#export]` beside the route table: inside it, present, and compiling. */
function checkModule(dir: string, pluginDir: string, spec: string, what: string, errors: string[]): void {
  const file = spec.split('#')[0] ?? '';
  // The loader refuses these at boot (ERR_PLUGIN_HANDLER_OUTSIDE_PLUGIN).
  const target = resolve(pluginDir, file);
  if (isAbsolute(file) || target === pluginDir || !isInside(pluginDir, target)) {
    errors.push(`${what} "${spec}" must be inside ${relative(dir, pluginDir) || 'the package'}`);
    return;
  }
  let resolved: string;
  try {
    resolved = require.resolve(target);
  } catch {
    errors.push(`${what} "${spec}" not found`);
    return;
  }
  const syntax = syntaxError(resolved);
  if (syntax) errors.push(`${what} "${spec}" does not compile: ${syntax}`);
}

// Ajv coerces a JSON null to these when a branch tries them: 0, "", false, or an array holding it.
const NULL_COERCED = new Set(['number', 'integer', 'string', 'boolean', 'array']);

const typeList = (schema: Record<string, unknown>): unknown[] => (Array.isArray(schema.type) ? schema.type : [schema.type]);

// A branch that accepts null as it is.
const takesNull = (schema: Record<string, unknown>): boolean =>
  typeList(schema).includes('null') || schema.nullable === true || schema.const === null || (Array.isArray(schema.enum) && schema.enum.includes(null));

// A local `#/...` ref resolved against the body schema; anything else is left as it is.
function deref(schema: unknown, root: unknown): unknown {
  if (!isMapping(schema) || typeof schema.$ref !== 'string' || !schema.$ref.startsWith('#/')) return schema;
  let target: unknown = root;
  for (const part of schema.$ref.slice(2).split('/')) target = isMapping(target) ? target[part.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
  return target ?? schema;
}

/**
 * Where a request body schema loses a JSON null: the Gateway validates bodies
 * with Fastify's Ajv, which coerces types. In `anyOf`, a number, integer,
 * string, boolean or array branch tried before the branch that takes null turns
 * null into 0, "", false or an array; in `oneOf`, both branches then match and the
 * request is refused. `type: [..., "null"]` keeps null. z.toJSONSchema writes a
 * bounded nullable scalar (`.min(0).nullable()`) and a nullable array as such an anyOf.
 */
export function nullCoercedPaths(schema: unknown, path = 'body', root: unknown = schema, ancestors = new Set<unknown>()): string[] {
  // A $ref can lead back to a schema being walked.
  if (!isMapping(schema) || ancestors.has(schema)) return [];
  ancestors.add(schema);
  const found: string[] = [];
  for (const keyword of ['anyOf', 'oneOf'] as const) {
    const branches = schema[keyword];
    if (!Array.isArray(branches)) continue;
    const resolved = branches.map((b) => deref(b, root)).filter(isMapping);
    const nullAt = resolved.findIndex(takesNull);
    if (nullAt < 0) continue;
    const scalarAt = resolved.findIndex((b) => !takesNull(b) && typeList(b).some((t) => NULL_COERCED.has(t as string)));
    if (scalarAt >= 0 && (keyword === 'oneOf' || scalarAt < nullAt)) found.push(path);
  }
  const children: Array<[string, unknown]> = [];
  for (const key of ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'] as const) {
    if (isMapping(schema[key])) for (const [k, v] of Object.entries(schema[key])) children.push([key === 'properties' ? `${path}.${k}` : `${path}/${key}/${k}`, v]);
  }
  for (const key of ['items', 'additionalProperties', 'contains', 'not', 'if', 'then', 'else'] as const) {
    if (isMapping(schema[key])) children.push([key === 'items' ? `${path}[]` : `${path}/${key}`, schema[key]]);
  }
  for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems', 'items'] as const) {
    if (Array.isArray(schema[key])) (schema[key] as unknown[]).forEach((v, i) => children.push([key === 'prefixItems' || key === 'items' ? `${path}[${i}]` : path, deref(v, root)]));
  }
  for (const [childPath, child] of children) found.push(...nullCoercedPaths(child, childPath, root, ancestors));
  ancestors.delete(schema);
  return [...new Set(found)];
}

// The body schema the Gateway enforces, as the loader builds it: from `http`
// only when the route has no `schema`, and an optional body may also be null.
function requestBodySchema(route: RouteTable['routes'][number]): { schema: unknown; optional: boolean } {
  if (route.schema) return { schema: route.schema.body, optional: false };
  const requestBody = route.http?.requestBody;
  if (!isMapping(requestBody) || !isMapping(requestBody.content) || !isMapping(requestBody.content['application/json'])) return { schema: undefined, optional: false };
  const schema = requestBody.content['application/json'].schema;
  if (!isMapping(schema)) return { schema: undefined, optional: false };
  return { schema, optional: requestBody.required !== true };
}

interface RouteTableSchema {
  properties: { routes: { items: { properties: Record<string, unknown> } } };
}

let routeKeys: { route: string[]; http: string[] } | null = null;

/** The keys a route and its `http` block may carry, read from the route-table schema so the two cannot drift. */
function allowedRouteKeys(): { route: string[]; http: string[] } {
  if (!routeKeys) {
    const schema = require('@tetherto/mdk-app-runtime/mdk-plugin.schema.json') as RouteTableSchema;
    const route = schema.properties.routes.items.properties;
    const http = route.http as { properties: Record<string, unknown> };
    routeKeys = { route: Object.keys(route), http: Object.keys(http.properties) };
  }
  return routeKeys;
}

/**
 * Route keys the loader and MCP never read: a misplaced key (`parameters` or
 * `requestBody` beside `http` rather than in it) passes every other check, yet
 * the route's MCP tool then has no inputs for them and the handler runs without
 * them. Path params and http.parameters that do not match are reported too.
 */
function routeShapeWarnings(name: string, route: RouteTable['routes'][number]): string[] {
  const warnings: string[] = [];
  // Checked here rather than as additionalProperties in the route-table schema:
  // a schema finding cannot say that an http key belongs under http, which is
  // the usual mistake.
  const { route: allowed, http: httpKeys } = allowedRouteKeys();
  for (const key of Object.keys(route)) {
    if (allowed.includes(key)) continue;
    const hint = httpKeys.includes(key) ? `it belongs under http (http.${key})` : `allowed: ${allowed.join(', ')}`;
    warnings.push(`${name}: route "${route.id}" has unknown key "${key}", which the Gateway and its MCP tool ignore (${hint})`);
  }
  // A stream route produces no MCP tool, and its params reach only its handler.
  if (route.stream === true) return warnings;
  const http = isMapping(route.http) ? route.http : {};
  const declared = new Set(
    (Array.isArray(http.parameters) ? http.parameters : [])
      .filter((p): p is Record<string, unknown> => isMapping(p) && p.in === 'path' && typeof p.name === 'string')
      .map((p) => p.name as string),
  );
  // The loader's own fallback: an empty http.path reads the flat path.
  const { pathParams } = require('@tetherto/mdk-app-runtime') as AppRuntime;
  const templated = pathParams(http.path || route.path);
  for (const param of templated) {
    if (declared.has(param)) continue;
    warnings.push(
      `${name}: route "${route.id}" path param "${param}" is not declared in http.parameters, so its MCP tool has no "${param}" input and the handler runs with params.${param} undefined ` +
        `(add { "in": "path", "name": "${param}", "required": true, "schema": { "type": "string" } })`,
    );
  }
  for (const param of declared) {
    if (templated.includes(param)) continue;
    warnings.push(
      `${name}: route "${route.id}" declares path param "${param}" in http.parameters, but its path has no {${param}}, so its MCP tool takes a "${param}" input that no Gateway request carries`,
    );
  }
  return warnings;
}

/**
 * Whether the http finding at `at` lies in a part the Gateway builds its own
 * schema from when the route has none (`_resolveHttpFields` in app-runtime's
 * plugin-loader): a query, path or header parameter (the last of that name
 * wins there), or the application/json request body.
 */
function builtFromHttp(http: Record<string, unknown>, at: string): boolean {
  if (at.startsWith('/requestBody/content/application~1json/schema')) return true;
  const match = /^\/parameters\/(\d+)\/schema/.exec(at);
  if (!match || !Array.isArray(http.parameters)) return false;
  const params = http.parameters as unknown[];
  const i = Number(match[1]);
  const param = params[i];
  if (!isMapping(param) || !['query', 'path', 'header'].includes(param.in as string)) return false;
  return !params.slice(i + 1).some((p) => isMapping(p) && p.in === param.in && p.name === param.name);
}

/**
 * The routes whose schema the Gateway or the MCP server refuses to run: a
 * `pattern` / `patternProperties`, a `format` outside the safe list, or a
 * `$ref` that cannot be followed. Either host then serves none of the app's
 * routes (the Gateway answers 404 and logs ERR_GATEWAY_ROUTE_SCHEMA_PATTERN;
 * MCP withholds the app's tools, ERR_MCP_ROUTE_SCHEMA_PATTERN). The rule is the hosts' own, from
 * @tetherto/mdk-app-runtime (route-schema-safety.js), applied as the Gateway
 * applies it: to each route as the loader normalizes it (a schema built from
 * `http` when the route has none), with no shared schemas. Unlike the Gateway,
 * which stops at the first route, every route is reported.
 */
function routeSchemaHazards(name: string, appId: string | undefined, routes: RouteTable['routes']): string[] {
  const { findRouteSchemaHazards, findHttpSchemaHazards, describeSchemaHazards, SAFE_FORMATS } = require('@tetherto/mdk-app-runtime') as AppRuntime;
  const { normalizeRoute } = require('@tetherto/mdk-app-runtime/lib/plugin-loader') as RouteNormalizer;
  const app = appId ? `app "${appId}"` : 'the app';
  const problems: string[] = [];
  for (const route of routes) {
    // A route the table schema already refused (say http.parameters that is no
    // array) may not normalize: report that, never throw, so a caller such as
    // `mdk add app` still rolls the install back.
    let gateway: ReturnType<AppRuntime['findRouteSchemaHazards']>;
    try {
      gateway = findRouteSchemaHazards(normalizeRoute(route));
    } catch (error) {
      problems.push(`${name}: route "${route.id}" could not be read as the Gateway reads it: ${message(error)}`);
      continue;
    }
    // MCP checks every non-stream route's `http` (every parameter, every body
    // content type), whatever the Gateway does. Findings the Gateway already
    // reported, for a schema it built from that same `http`, are not repeated.
    const http = route.http;
    const mcp = route.stream !== true && isMapping(http)
      ? findHttpSchemaHazards(route).filter((f) => route.schema || !builtFromHttp(http, f.at))
      : [];
    const parts: string[] = [];
    const hosts: string[] = [];
    if (gateway.length) {
      parts.push(`schema${route.schema ? '' : ' (built from http)'} uses ${describeSchemaHazards(gateway)}`);
      hosts.push(`the Gateway refuses to serve ${app} (none of its routes is mounted, so each answers 404)`);
    }
    if (mcp.length) {
      parts.push(`http uses ${describeSchemaHazards(mcp)}`);
      if (!gateway.length) hosts.push(`the MCP server withholds every tool of ${app}`);
    }
    if (!parts.length) continue;
    const code = gateway.length ? 'ERR_GATEWAY_ROUTE_SCHEMA_PATTERN' : 'ERR_MCP_ROUTE_SCHEMA_PATTERN';
    problems.push(
      `${code}: ${name}: route "${route.id}" ${parts.join('; ')}. ` +
        `${hosts.join('; ')}: a route schema may not use pattern or patternProperties, a format outside the safe list ` +
        `(${SAFE_FORMATS.join(', ')}), or a $ref that does not resolve inside the same schema part. Check the value in the controller instead`,
    );
  }
  return problems;
}

function checkRouteTable(dir: string, errors: string[], warnings: string[], appId?: string): { routes: number; pluginDir: string | null } {
  const name = ROUTE_TABLES.find((candidate) => existsSync(join(dir, candidate)));
  if (!name) {
    errors.push('mdk-plugin.json: not found (looked in plugin/ and the package root)');
    return { routes: 0, pluginDir: null };
  }
  const pluginDir = resolve(dir, name, '..');
  const table = readFile(dir, name, JSON.parse, errors);
  if (table === undefined) return { routes: 0, pluginDir };

  const loader = require('@tetherto/mdk-gateway/workers/lib/plugin-loader') as PluginLoader;
  try {
    loader.validateManifest(table, name);
  } catch (error) {
    errors.push(message(error));
    return { routes: 0, pluginDir };
  }

  // The loader's rules run first, so an author sees the error the runtime would throw.
  // The schema adds what the loader does not check: the OpenAPI-shaped form, as
  // warnings, or as errors for a table that declares routeTableVersion.
  const { validateRouteTable } = require('@tetherto/mdk-app-runtime') as AppRuntime;
  const schema = validateRouteTable(table);
  errors.push(...schema.errors.map((e) => labelled(name, e)));
  warnings.push(...schema.warnings.map((w) => labelled(name, w)));

  const { routes } = table as RouteTable;
  errors.push(...routeSchemaHazards(name, appId, routes));
  for (const route of routes) {
    checkModule(dir, pluginDir, route.handler, `${name}: route "${route.id}" handler`, errors);
    warnings.push(...routeShapeWarnings(name, route));
    if (!nonEmpty(route.description)) {
      // The reference generator falls back to http.description; the MCP tool reads only the top-level field.
      const httpDescription = isMapping(route.http) ? route.http.description : undefined;
      warnings.push(nonEmpty(httpDescription)
        ? `${name}: route "${route.id}" has no top-level description, so its MCP tool falls back to the app's description (the API reference uses http.description)`
        : `${name}: route "${route.id}" has no description, so its API reference shows Purpose as "Not declared" and its MCP tool falls back to the app's description`);
    }
    // Read only by an authVerifier: spec.rbac, which mdk run always enforces, decides who may call a route.
    if (route.permissions !== undefined) {
      warnings.push(`${name}: route "${route.id}" sets permissions, which spec.rbac ignores, so they gate nothing under mdk run (declare verb or resourceName, and grant the route in spec.rbac)`);
    }
    const { schema, optional } = requestBodySchema(route);
    const own = nullCoercedPaths(schema);
    for (const path of own) {
      warnings.push(`${name}: route "${route.id}" ${path} pairs a null branch with a number, integer, string, boolean or array one in anyOf/oneOf, so the Gateway coerces a JSON null to 0, "", false or an array, or refuses it (write type: [<type>, "null"] beside the other keywords instead)`);
    }
    if (optional && !own.includes('body') && nullCoercedPaths({ anyOf: [schema, { type: 'null' }] }).includes('body')) {
      warnings.push(`${name}: route "${route.id}" body is optional, so the Gateway wraps it in anyOf with null and coerces a JSON null body to 0, "", false or an array (set requestBody.required: true, or write type: [<type>, "null"] in the body schema)`);
    }
  }
  return { routes: routes.length, pluginDir };
}

/**
 * Checks an app package before it is published: the manifest, its version against
 * package.json, the permission rules' shape, the route table (by the Gateway's own
 * rules) and that every handler and `main` compiles. Nothing is executed, so a module
 * that throws when loaded or a missing named export only shows when the app starts.
 * A built UI (`ui/`) is checked by `checkAppUi`: syntax, imports, no bundled React,
 * and with `runUiContract` its exports.
 */
export function validateApp(dir: string, opts: ValidateAppOptions = {}): AppValidation {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return { errors: [`${dir}: not a directory`], warnings: [], manifest: undefined as unknown as AppManifest, routes: 0, ui: false };
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  const pkg = readFile(dir, 'package.json', JSON.parse, errors);
  // `mdk add` installs with --ignore-scripts, so an app that needs one of these installs broken.
  if (isMapping(pkg) && isMapping(pkg.scripts)) {
    for (const script of INSTALL_SCRIPTS) {
      if (pkg.scripts[script] !== undefined) {
        warnings.push(`package.json: scripts.${script} does not run when the app is installed (mdk add passes --ignore-scripts)`);
      }
    }
  }
  const manifest = readFile(dir, APP_MANIFEST, parseYaml, errors);
  if (manifest !== undefined) {
    checkManifest(manifest, pkg, errors);
  }
  const id = isMapping(manifest) && typeof manifest.id === 'string' ? manifest.id : undefined;
  if (id?.startsWith('com.example.')) {
    warnings.push(`${APP_MANIFEST}: "id" ${id} is the scaffold placeholder; set your own reverse-DNS id (mdk create app --id) before publishing`);
  }

  const { routes, pluginDir } = checkRouteTable(dir, errors, warnings, id);
  const main = isMapping(manifest) ? manifest.main : undefined;
  if (pluginDir && typeof main === 'string' && main.trim()) {
    checkModule(dir, pluginDir, main, `${APP_MANIFEST}: main`, errors);
  }

  const ui = existsSync(join(dir, 'ui'));
  if (ui) {
    const check = checkAppUi(dir, { id, runContract: opts.runUiContract });
    errors.push(...check.errors);
    warnings.push(...check.warnings);
  }

  return { errors, warnings, manifest: manifest as AppManifest, routes, ui };
}
