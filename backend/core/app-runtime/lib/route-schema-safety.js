'use strict'

// Which parts of an app's route schema may run on a host's own event loop.
//
// The Gateway compiles every app's route schema with Fastify's Ajv, and the
// MCP server checks every tool call against the same schemas, in their own
// process: one slow regular expression there stalls every app's requests, not
// only its own app's. A `pattern` or `patternProperties` expression runs on
// V8's backtracking engine, and no check of an expression's shape catches every
// super-linear one (`^(a+)+$`, or even `\s+$` on a long string), so neither
// keyword is allowed. A `format` runs one of ajv-formats' regular expressions
// or functions, so only the formats in SAFE_FORMATS are: each is a function or
// an expression whose work is bounded by a small constant or linear in the
// input. A `$ref` is followed into the schema it names, so a keyword cannot
// hide behind one; a `$ref` that cannot be resolved here is refused too, since
// what it names cannot be checked (and Ajv would fail to compile it anyway).
//
// A controller, which runs in the app's own runtime process, can still check
// any format it needs.
//
// The functions return findings; each host turns them into its own error code
// (ERR_GATEWAY_ROUTE_SCHEMA_PATTERN, ERR_MCP_ROUTE_SCHEMA_PATTERN).

const REGEX_KEYWORDS = Object.freeze(['pattern', 'patternProperties'])

// ajv-formats (full mode, what @fastify/ajv-compiler adds) formats whose check
// is safe on a shared event loop:
//   date, time, date-time, iso-time, iso-date-time - a fixed-shape expression
//     plus arithmetic on the parts
//   uuid, ipv4, ipv6 - anchored expressions with bounded repetition only
//   hostname - its lookahead caps the input at 254 characters first
//   int32, int64, float, double - number checks, no expression
//   password, binary - accepted unchecked
// Left out, though ajv-formats has them: email, uri, uri-reference, url,
// uri-template, regex (compiles the input as an expression), byte (a multiline
// expression retried at every line), duration, json-pointer,
// json-pointer-uri-fragment and relative-json-pointer. Those are long
// hand-written expressions with nested or overlapping quantifiers, or are
// rarely needed in a route schema; check them in the controller.
const SAFE_FORMATS = Object.freeze([
  'date', 'time', 'date-time', 'iso-time', 'iso-date-time',
  'uuid', 'ipv4', 'ipv6', 'hostname',
  'int32', 'int64', 'float', 'double',
  'password', 'binary'
])
const SAFE_FORMAT_SET = new Set(SAFE_FORMATS)

// Keywords whose value is data, not a schema: a `pattern` key inside one is
// not a keyword. A `$ref` can still point into one, and is followed there.
const DATA_KEYWORDS = new Set(['enum', 'const', 'default', 'examples', 'example', 'required', 'description', 'title', '$comment'])

// Keywords whose value maps names to schemas: a property called "pattern" is a
// name, and its value a schema to walk.
const NAME_MAPS = new Set(['properties', 'definitions', '$defs', 'dependentSchemas', 'dependencies'])

// The keywords whose subschemas fast-json-stringify validates with Ajv to
// choose what to serialize.
const SERIALIZER_VALIDATED = new Set(['anyOf', 'oneOf', 'if', 'then', 'else'])

// Dynamic references resolve at validation time, so what they reach cannot be
// checked here.
const DYNAMIC_REFS = ['$dynamicRef', '$recursiveRef']

// The parts of a Fastify route schema Fastify compiles, each as its own root
// document (a `#/...` reference resolves inside the part). `response` maps a
// status code to its schema. The rest (summary, tags, OpenAPI `responses`) is
// metadata Fastify does not compile.
//
// A `response` schema is compiled by fast-json-stringify into a serializer,
// not a validator, so less of it runs: a `pattern` or `format` there is never
// checked, except inside the branches it picks between by validating the reply
// with Ajv (`anyOf`, `oneOf`, `if`/`then`/`else`), where everything runs; and
// `patternProperties` always runs, each expression tested on every key of the
// reply. So in a response, `pattern` and `format` count only inside a branch.
const ROUTE_SCHEMA_PARTS = ['body', 'querystring', 'query', 'params', 'headers']

const _isObject = (v) => v !== null && typeof v === 'object'

function _ptr (segment) {
  return String(segment).replace(/~/g, '~0').replace(/\//g, '~1')
}

function _unptr (segment) {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~')
}

// The node a JSON pointer fragment (`/definitions/a`) names inside `doc`, or
// undefined. Only own properties are followed.
function _resolvePointer (doc, fragment) {
  if (fragment === '') return doc
  if (!fragment.startsWith('/')) return undefined
  let node = doc
  for (const raw of fragment.slice(1).split('/')) {
    let key
    try {
      key = _unptr(decodeURIComponent(raw))
    } catch {
      return undefined
    }
    if (!_isObject(node) || !Object.hasOwn(node, key)) return undefined
    node = node[key]
  }
  return node
}

// Every `$id` in a document, mapped to its node, so `$ref: "<id>#/..."` can be
// resolved. Ids are matched as written (a trailing `#` dropped), with no URI
// resolution: a reference that needs one is left unresolved, and so refused.
function _collectIds (node, out, seen) {
  if (!_isObject(node) || seen.has(node)) return out
  seen.add(node)
  if (!Array.isArray(node) && typeof node.$id === 'string') {
    const id = node.$id.replace(/#$/, '')
    if (id && !out.has(id)) out.set(id, node)
  }
  for (const [key, value] of Array.isArray(node) ? node.entries() : Object.entries(node)) {
    if (!Array.isArray(node) && DATA_KEYWORDS.has(key)) continue
    _collectIds(value, out, seen)
  }
  return out
}

/**
 * Every place in a schema that would run an unsafe regular expression on the
 * host, or that cannot be checked: `pattern` and `patternProperties`, a
 * `format` not in SAFE_FORMATS, and a `$ref` that does not resolve to the same
 * document or to one of `opts.schemas`. A `$ref` that resolves is followed,
 * once per target, so a cycle ends.
 *
 * @param {*} schema - one root schema (a `#/...` reference resolves inside it)
 * @param {object} [opts]
 * @param {string} [opts.at=''] - JSON pointer prefix for the findings
 * @param {Object<string, object>} [opts.schemas] - shared schemas by `$id`, as
 *   a host registers them with Fastify's addSchema (`$ref: "<id>#/..."`)
 * @param {boolean} [opts.serializer=false] - the schema is a response schema,
 *   compiled to a serializer: `pattern` and `format` count only inside the
 *   branches the serializer validates (`anyOf`, `oneOf`, `if`/`then`/`else`)
 * @returns {{ at: string, keyword: string, detail?: string }[]}
 */
function findUnsafeSchemaKeywords (schema, opts = {}) {
  const out = []
  const rootAt = opts.at || ''
  const shared = new Map()
  for (const [id, s] of Object.entries(opts.schemas || {})) shared.set(id.replace(/#$/, ''), { node: s, at: `${id.replace(/#$/, '')}#` })
  const ids = _collectIds(schema, new Map(), new WeakSet())
  // A node is walked once as validated and once as only serialized: a branch
  // can reach, through a $ref, a node first walked outside any branch.
  const visited = { true: new WeakSet(), false: new WeakSet() }

  // The node `ref` names and the document it sits in, or null. A target in
  // this document is reported where it sits (`/body/definitions/a`), one in
  // a shared schema by its id (`common#/definitions/a`).
  function resolve (ref, base, refAt) {
    const hash = ref.indexOf('#')
    const uri = hash === -1 ? ref : ref.slice(0, hash)
    const fragment = hash === -1 ? '' : ref.slice(hash + 1)
    let doc
    if (uri === '') doc = base
    else if (ids.has(uri)) doc = { node: ids.get(uri), at: `${refAt}(${uri})` }
    else if (shared.has(uri)) doc = shared.get(uri)
    else return null
    const node = _resolvePointer(doc.node, fragment)
    if (node === undefined) return null
    return { node, at: doc.at + fragment, base: doc }
  }

  // `validated`: whether this node's keywords run as validation (always, but in
  // a serializer only inside a branch it validates).
  function walk (node, at, base, validated) {
    if (!_isObject(node) || visited[validated].has(node)) return
    visited[validated].add(node)
    if (Array.isArray(node)) {
      node.forEach((s, i) => walk(s, `${at}/${i}`, base, validated))
      return
    }
    // A subschema with its own `$id` is the document its `#/...` references resolve in.
    if (typeof node.$id === 'string' && node !== base.node) base = { node, at }

    for (const keyword of REGEX_KEYWORDS) {
      if (!validated && keyword === 'pattern') continue
      if (Object.hasOwn(node, keyword)) out.push({ at: `${at}/${keyword}`, keyword })
    }
    if (validated && Object.hasOwn(node, 'format')) {
      const f = node.format
      if (typeof f !== 'string' || !SAFE_FORMAT_SET.has(f)) {
        out.push({ at: `${at}/format`, keyword: 'format', detail: `${JSON.stringify(f)} is not a safe format` })
      }
    }
    for (const keyword of DYNAMIC_REFS) {
      if (Object.hasOwn(node, keyword)) out.push({ at: `${at}/${keyword}`, keyword, detail: 'a dynamic reference cannot be checked' })
    }
    if (Object.hasOwn(node, '$ref')) {
      const ref = node.$ref
      const target = typeof ref === 'string' ? resolve(ref, base, `${at}/$ref`) : null
      if (!target) out.push({ at: `${at}/$ref`, keyword: '$ref', detail: `${JSON.stringify(ref)} does not resolve to this schema or a shared one` })
      else walk(target.node, target.at, target.base, validated)
    }

    for (const [key, value] of Object.entries(node)) {
      if (DATA_KEYWORDS.has(key) || key === '$ref' || key === 'format') continue
      // patternProperties' own values are schemas too, but the keyword is refused already.
      if (REGEX_KEYWORDS.includes(key)) continue
      const inner = validated || SERIALIZER_VALIDATED.has(key)
      if (NAME_MAPS.has(key) && _isObject(value) && !Array.isArray(value)) {
        for (const [name, sub] of Object.entries(value)) walk(sub, `${at}/${key}/${_ptr(name)}`, base, inner)
      } else {
        walk(value, `${at}/${_ptr(key)}`, base, inner)
      }
    }
  }

  walk(schema, rootAt, { node: schema, at: rootAt }, !opts.serializer)
  return out
}

/**
 * The findings for a normalized route-table entry's Fastify `schema` (what the
 * app-runtime plugin loader returns): each compiled part (`body`,
 * `querystring`, `params`, `headers`, and each `response` status) is checked
 * as its own root document, as Fastify compiles it; a response as the
 * serializer runs it (`opts.serializer`).
 *
 * @param {{ schema?: object }} route
 * @param {object} [opts] - `{ schemas }`, as findUnsafeSchemaKeywords takes
 * @returns {{ at: string, keyword: string, detail?: string }[]}
 */
function findRouteSchemaHazards (route, opts = {}) {
  const schema = route && route.schema
  if (!_isObject(schema)) return []
  const out = []
  for (const part of ROUTE_SCHEMA_PARTS) {
    if (Object.hasOwn(schema, part)) out.push(...findUnsafeSchemaKeywords(schema[part], { ...opts, at: `/${part}` }))
  }
  if (_isObject(schema.response)) {
    for (const [status, s] of Object.entries(schema.response)) {
      out.push(...findUnsafeSchemaKeywords(s, { ...opts, at: `/response/${_ptr(status)}`, serializer: true }))
    }
  }
  return out
}

/**
 * The findings of an OpenAPI-shaped route's `http` block (what the MCP server
 * builds its tools from): each parameter's schema and each request body
 * media type's schema, as its own root document.
 *
 * @param {{ http?: object }} route
 * @param {object} [opts] - `{ schemas }`, as findUnsafeSchemaKeywords takes
 * @returns {{ at: string, keyword: string, detail?: string }[]}
 */
function findHttpSchemaHazards (route, opts = {}) {
  const http = route && route.http
  if (!_isObject(http)) return []
  const out = []
  ;(Array.isArray(http.parameters) ? http.parameters : []).forEach((param, i) => {
    if (_isObject(param)) out.push(...findUnsafeSchemaKeywords(param.schema, { ...opts, at: `/parameters/${i}/schema` }))
  })
  const content = http.requestBody && http.requestBody.content
  if (_isObject(content)) {
    for (const [type, media] of Object.entries(content)) {
      if (_isObject(media)) out.push(...findUnsafeSchemaKeywords(media.schema, { ...opts, at: `/requestBody/content/${_ptr(type)}/schema` }))
    }
  }
  return out
}

/**
 * The findings as one line for an error message:
 * `/body/properties/id/pattern, /query/properties/e/format ("email" is not a safe format)`.
 * @param {{ at: string, detail?: string }[]} findings
 * @returns {string}
 */
function describeSchemaHazards (findings) {
  return findings.map((f) => (f.detail ? `${f.at} (${f.detail})` : f.at)).join(', ')
}

module.exports = {
  SAFE_FORMATS,
  findUnsafeSchemaKeywords,
  findRouteSchemaHazards,
  findHttpSchemaHazards,
  describeSchemaHazards
}
