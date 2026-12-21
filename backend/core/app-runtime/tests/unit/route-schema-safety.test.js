'use strict'

const test = require('brittle')
const {
  SAFE_FORMATS,
  findUnsafeSchemaKeywords,
  findRouteSchemaHazards,
  findHttpSchemaHazards,
  describeSchemaHazards
} = require('../../lib/route-schema-safety')

const ats = (findings) => findings.map((f) => f.at)

test('route schema safety - finds pattern and patternProperties anywhere a schema can sit', (t) => {
  t.alike(findUnsafeSchemaKeywords({ type: 'object', properties: { id: { type: 'string', maxLength: 64 } } }), [], 'a schema without either keyword')
  t.alike(ats(findUnsafeSchemaKeywords({ properties: { id: { type: 'string', pattern: '^(a+)+$' } } })), ['/properties/id/pattern'])
  t.alike(ats(findUnsafeSchemaKeywords({ patternProperties: { '^x-': { type: 'string' } } })), ['/patternProperties'])
  t.alike(ats(findUnsafeSchemaKeywords({ anyOf: [{ type: 'null' }, { items: { pattern: 'a*' } }] })), ['/anyOf/1/items/pattern'])
  t.alike(ats(findUnsafeSchemaKeywords({ propertyNames: { pattern: '^[a-z]+$' } })), ['/propertyNames/pattern'])
  t.alike(ats(findUnsafeSchemaKeywords({ properties: { 'a/b': { pattern: 'x' } } })), ['/properties/a~1b/pattern'], 'a name is escaped in the pointer')
})

test('route schema safety - a keyword name used as a property name or as data is not a keyword', (t) => {
  t.alike(findUnsafeSchemaKeywords({ properties: { pattern: { type: 'string' }, format: { type: 'string' } }, required: ['pattern'] }), [], 'properties named pattern and format')
  t.alike(findUnsafeSchemaKeywords({ enum: [{ pattern: 'a' }], default: { format: 'email' }, examples: [{ pattern: 'x' }] }), [], 'data keywords')
})

test('route schema safety - only the safe formats are allowed', (t) => {
  for (const format of SAFE_FORMATS) t.alike(findUnsafeSchemaKeywords({ type: 'string', format }), [], format)
  for (const format of ['email', 'uri', 'uri-reference', 'url', 'uri-template', 'regex', 'byte', 'duration', 'json-pointer', 'relative-json-pointer', 'made-up']) {
    const found = findUnsafeSchemaKeywords({ properties: { v: { type: 'string', format } } })
    t.alike(found, [{ at: '/properties/v/format', keyword: 'format', detail: `${JSON.stringify(format)} is not a safe format` }], format)
  }
  t.is(findUnsafeSchemaKeywords({ format: { $ref: '#' } }).length, 1, 'a format that is not a string')
  t.ok(Object.isFrozen(SAFE_FORMATS))
})

test('route schema safety - a local $ref is followed, also into data, and a cycle ends', (t) => {
  // The definition is walked where it sits, whether or not a $ref reaches it.
  t.alike(ats(findUnsafeSchemaKeywords({ properties: { id: { $ref: '#/definitions/id' } }, definitions: { id: { pattern: 'x' } } })), ['/definitions/id/pattern'])
  // A $ref into an enum makes the data a schema.
  t.alike(ats(findUnsafeSchemaKeywords({ enum: [{ pattern: '(a+)+$' }], properties: { x: { $ref: '#/enum/0' } } })), ['/enum/0/pattern'])
  t.alike(ats(findUnsafeSchemaKeywords({ $defs: { 'a~b': { format: 'email' } }, items: { $ref: '#/$defs/a~0b' } })), ['/$defs/a~0b/format'])
  // Cycles: the root, and two definitions naming each other.
  t.alike(findUnsafeSchemaKeywords({ type: 'object', properties: { child: { $ref: '#' } } }), [], 'a recursive schema')
  const loop = { definitions: { a: { items: { $ref: '#/definitions/b' } }, b: { items: { $ref: '#/definitions/a' }, format: 'uri' } }, $ref: '#/definitions/a' }
  t.alike(ats(findUnsafeSchemaKeywords(loop)), ['/definitions/b/format'], 'reported once')
  t.alike(ats(findUnsafeSchemaKeywords({ properties: { x: { $ref: '#/definitions/x' } }, definitions: { x: { type: 'string' } } }, { at: '/body' })), [], 'with a prefix')
})

test('route schema safety - a $ref that does not resolve is refused', (t) => {
  const found = findUnsafeSchemaKeywords({ properties: { x: { $ref: '#/definitions/missing' } } }, { at: '/body' })
  t.alike(found, [{ at: '/body/properties/x/$ref', keyword: '$ref', detail: '"#/definitions/missing" does not resolve to this schema or a shared one' }])
  t.alike(ats(findUnsafeSchemaKeywords({ $ref: 'https://example.com/s.json' })), ['/$ref'], 'a remote document')
  t.alike(ats(findUnsafeSchemaKeywords({ $ref: '#anchor' })), ['/$ref'], 'an anchor')
  t.alike(ats(findUnsafeSchemaKeywords({ $ref: 1 })), ['/$ref'], 'not a string')
  t.alike(ats(findUnsafeSchemaKeywords({ $ref: '#/%E0%A4%A' })), ['/$ref'], 'a pointer that does not decode')
  t.alike(ats(findUnsafeSchemaKeywords({ $ref: '#/constructor' })), ['/$ref'], 'only own properties')
  t.alike(ats(findUnsafeSchemaKeywords({ $dynamicRef: '#meta', $recursiveRef: '#' })), ['/$dynamicRef', '/$recursiveRef'])
})

test('route schema safety - a $ref to an $id in the schema or a shared schema is followed', (t) => {
  const inner = { $id: 'item', definitions: { s: { pattern: 'x' } } }
  t.alike(ats(findUnsafeSchemaKeywords({ definitions: { item: inner }, items: { $ref: 'item#/definitions/s' } })), ['/definitions/item/definitions/s/pattern'])
  // Inside a subschema with its own $id, `#/...` resolves against that subschema.
  const scoped = { definitions: { sub: { $id: 'sub', definitions: { v: { format: 'url' } }, items: { $ref: '#/definitions/v' } } } }
  t.alike(ats(findUnsafeSchemaKeywords(scoped)), ['/definitions/sub/definitions/v/format'])

  const schemas = { common: { definitions: { id: { type: 'string', pattern: '^(a|a)*$' }, ok: { type: 'string' } } } }
  t.alike(ats(findUnsafeSchemaKeywords({ $ref: 'common#/definitions/id' }, { schemas })), ['common#/definitions/id/pattern'])
  t.alike(findUnsafeSchemaKeywords({ $ref: 'common#/definitions/ok' }, { schemas }), [])
  t.alike(ats(findUnsafeSchemaKeywords({ $ref: 'common#/definitions/ok' })), ['/$ref'], 'not registered')
})

test('route schema safety - findRouteSchemaHazards checks each compiled part as its own document', (t) => {
  t.alike(findRouteSchemaHazards({ id: 'r' }), [], 'no schema')
  t.alike(findRouteSchemaHazards(null), [])
  const route = {
    schema: {
      summary: 'metadata is not compiled',
      responses: { 200: { description: 'OpenAPI', content: { 'application/json': { schema: { format: 'email' } } } } },
      body: { properties: { a: { $ref: '#/definitions/a' } }, definitions: { a: { pattern: 'x' } } },
      querystring: { properties: { q: { format: 'uri' } } },
      params: { properties: { id: { $ref: '#/definitions/a' } } },
      headers: { properties: { h: { type: 'string' } } },
      response: { 200: { patternProperties: { x: {} } } }
    }
  }
  t.alike(ats(findRouteSchemaHazards(route)), [
    '/body/definitions/a/pattern',
    '/querystring/properties/q/format',
    '/params/properties/id/$ref',
    '/response/200/patternProperties'
  ])
})

test('route schema safety - a response schema counts what its serializer runs', (t) => {
  const response = (schema) => ats(findRouteSchemaHazards({ schema: { response: { 200: schema } } }))
  // Serialized only: pattern and format never run.
  t.alike(response({ properties: { email: { type: 'string', format: 'email' }, id: { type: 'string', pattern: '^(a+)+$' } } }), [])
  // patternProperties is tested on every key of the reply.
  t.alike(response({ properties: { m: { patternProperties: { '^(a+)+$': {} } } } }), ['/response/200/properties/m/patternProperties'])
  // The branches the serializer picks between are validated, so everything in them runs.
  t.alike(response({ anyOf: [{ properties: { e: { format: 'email' } } }, { type: 'null' }] }), ['/response/200/anyOf/0/properties/e/format'])
  t.alike(response({ oneOf: [{ pattern: 'x' }] }), ['/response/200/oneOf/0/pattern'])
  t.alike(response({ if: { format: 'uri' }, then: { pattern: 'x' }, else: {} }), ['/response/200/if/format', '/response/200/then/pattern'])
  // A node reached outside a branch and again from inside one is checked as validated there.
  t.alike(response({ properties: { a: { $ref: '#/definitions/a' }, b: { anyOf: [{ $ref: '#/definitions/a' }] } }, definitions: { a: { format: 'email' } } }),
    ['/response/200/definitions/a/format'])
  // A $ref the serializer cannot resolve is still refused.
  t.alike(response({ $ref: 'missing#' }), ['/response/200/$ref'])
})

test('route schema safety - findHttpSchemaHazards checks parameters and request bodies', (t) => {
  t.alike(findHttpSchemaHazards({ id: 'r' }), [])
  const route = {
    http: {
      parameters: [{ in: 'path', name: 'id', schema: { type: 'string', pattern: '^([a-z]+)*$' } }, null, { in: 'query', name: 'q' }],
      requestBody: { content: { 'application/json': { schema: { properties: { e: { format: 'email' } } } } } }
    }
  }
  const found = findHttpSchemaHazards(route)
  t.alike(ats(found), ['/parameters/0/schema/pattern', '/requestBody/content/application~1json/schema/properties/e/format'])
  t.is(describeSchemaHazards(found), '/parameters/0/schema/pattern, /requestBody/content/application~1json/schema/properties/e/format ("email" is not a safe format)')
})
