'use strict'

const path = require('path')
// The module-context loader app-runtime ships (fs/path/module only), so the
// MCP server does not install the worker runtime and device kit.
const { createModuleContext } = require('@tetherto/mdk-app-runtime/lib/module-context')
const { confinedHandlerPath, resolveConfinedHandler } = require('@tetherto/mdk-app-runtime')

function _validateManifest (manifest, pluginDir) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error(`ERR_PLUGIN_MANIFEST_INVALID: ${pluginDir}: must be a JSON object`)
  }

  for (const field of ['name', 'version']) {
    if (typeof manifest[field] !== 'string' || !manifest[field]) {
      throw new Error(`ERR_PLUGIN_MANIFEST_INVALID: ${pluginDir}: missing required field "${field}"`)
    }
  }

  if (!Array.isArray(manifest.tools) || manifest.tools.length === 0) {
    throw new Error(`ERR_PLUGIN_MANIFEST_INVALID: ${pluginDir}: "tools" must be a non-empty array`)
  }

  const seenIds = new Set()

  for (const tool of manifest.tools) {
    if (typeof tool.id !== 'string' || !tool.id) {
      throw new Error(`ERR_PLUGIN_MANIFEST_INVALID: ${pluginDir}: tool missing required field "id"`)
    }

    if (typeof tool.handler !== 'string' || !tool.handler) {
      throw new Error(`ERR_PLUGIN_MANIFEST_INVALID: ${pluginDir}: tool "${tool.id}" missing required field "handler"`)
    }

    if (typeof tool.description !== 'string' || !tool.description) {
      throw new Error(`ERR_PLUGIN_MANIFEST_INVALID: ${pluginDir}: tool "${tool.id}" missing required field "description"`)
    }

    for (const field of ['annotations', 'agent']) {
      const value = tool[field]
      if (value === undefined) continue
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`ERR_PLUGIN_MANIFEST_INVALID: ${pluginDir}: tool "${tool.id}" field "${field}" must be an object`)
      }
    }

    if (seenIds.has(tool.id)) {
      throw new Error(`ERR_PLUGIN_TOOL_DUPLICATE_ID: ${pluginDir}: duplicate tool id "${tool.id}"`)
    }
    seenIds.add(tool.id)
  }
}

function loadPlugin (pluginDir, context) {
  const manifestPath = path.join(pluginDir, 'mcp-plugin.json')

  let manifest
  try {
    manifest = require(manifestPath)
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') {
      throw new Error(`ERR_PLUGIN_MANIFEST_MISSING: ${pluginDir}`)
    }
    throw new Error(`ERR_PLUGIN_MANIFEST_INVALID: ${pluginDir}: ${err.message}`)
  }

  _validateManifest(manifest, pluginDir)

  // One private module registry per plugin: tool files and everything they
  // require in-package (their lib/client.js, say) load fresh for this plugin,
  // and '@tetherto/mdk-mcp/plugin' resolves to its own frozen context.
  const moduleContext = createModuleContext({
    dir: pluginDir,
    ambient: context ? { '@tetherto/mdk-mcp/plugin': context } : {},
    label: `[mdk-mcp-plugin:${manifest.name}]`
  })

  const tools = manifest.tools.map(tool => {
    const [handlerFile, namedExport] = tool.handler.split('#')
    const what = `tool "${tool.id}" handler "${handlerFile}"`
    // A handler outside the plugin dir (../, an absolute path, a symlink out)
    // would load code the operator never pointed the server at.
    const handlerPath = confinedHandlerPath(pluginDir, handlerFile, what)
    const file = resolveConfinedHandler(moduleContext, pluginDir, handlerPath, what)
    if (!file) throw new Error(`ERR_PLUGIN_HANDLER_NOT_FOUND: ${pluginDir}: tool "${tool.id}" handler "${tool.handler}"`)

    let mod
    try {
      mod = moduleContext.load(file)
    } catch (err) {
      if (err.code === 'MODULE_NOT_FOUND') {
        throw new Error(`ERR_PLUGIN_HANDLER_NOT_FOUND: ${pluginDir}: tool "${tool.id}" handler "${tool.handler}"`)
      }
      throw new Error(`ERR_PLUGIN_HANDLER_NOT_FOUND: ${pluginDir}: tool "${tool.id}": ${err.message}`)
    }

    const resolved = namedExport ? mod[namedExport] : mod
    const handler = resolved && resolved.handler

    if (typeof handler !== 'function') {
      throw new Error(`ERR_PLUGIN_HANDLER_NOT_FUNCTION: ${pluginDir}: tool "${tool.id}" must export a "handler" function`)
    }

    return {
      id: tool.id,
      description: tool.description,
      schema: resolved.schema || {},
      // A tool that does not declare itself read-only is treated as a write:
      // the server withholds it unless writes are opted into.
      annotations: { readOnlyHint: false, ...tool.annotations },
      agent: tool.agent,
      _handler: handler
    }
  })

  return { manifest, tools }
}

module.exports = { loadPlugin }
