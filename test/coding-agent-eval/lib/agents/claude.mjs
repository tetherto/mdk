/**
 * Claude Code adapter. Starts one headless test agent in a workspace on the developer's own login (no API key), with
 * only that workspace's project settings: none of the developer's CLAUDE.md, memory, skills or MCP servers. Then turns
 * its stream-json transcript into the runner's common log.
 *
 * It exports the three functions every adapter does (see ./index.mjs).
 */

import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { WORK_ROOT, run } from '../workspace.mjs'

export function version () {
  return run('claude', ['--version'], process.cwd()).trim().split(' ')[0]
}

/** Sibling paths under `WORK_ROOT` that must stay unreadable to a test agent without blocking its own `workspace`. */
function workRootDenyPaths (workspace, extraDenyPaths = []) {
  const paths = new Set(extraDenyPaths.filter((p) => p && p !== workspace))
  for (const sub of ['transcripts', 'starters', 'regrade', 'verify']) paths.add(join(WORK_ROOT, sub))
  if (existsSync(WORK_ROOT)) {
    for (const entry of readdirSync(WORK_ROOT)) {
      if (entry.startsWith('base-')) paths.add(join(WORK_ROOT, entry))
    }
  }
  const labelDir = dirname(workspace)
  const ownName = basename(workspace)
  if (existsSync(labelDir)) {
    for (const entry of readdirSync(labelDir)) {
      if (entry !== ownName) paths.add(join(labelDir, entry))
    }
  }
  return [...paths].sort()
}

/**
 * Settings for the test agent. File tools are denied the developer's home tree outside the workspace and sibling eval
 * runs/transcripts under `WORK_ROOT`. With `sandbox`, shell commands are confined too (needs bubblewrap and socat on
 * Linux); without it, shell reads outside the workspace are caught afterwards by the leak check.
 */
function settings ({ workspace, repoRoot, sandbox, denyPaths }) {
  const home = homedir()
  const blockedDirs = [repoRoot, `${home}/.claude`, ...workRootDenyPaths(workspace, denyPaths)]
  const s = {
    permissions: {
      defaultMode: 'acceptEdits',
      allow: ['Bash', 'WebFetch', 'WebSearch'],
      deny: [
        ...blockedDirs.flatMap((dir) => [`Read(${dir}/**)`, `Grep(${dir}/**)`, `Glob(${dir}/**)`]),
        `Edit(${repoRoot}/**)`,
        `Write(${repoRoot}/**)`
      ]
    }
  }
  if (sandbox) {
    s.sandbox = {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: {
        denyRead: blockedDirs,
        allowWrite: [workspace, `${home}/.npm`, '/tmp']
      },
      network: { allowLocalBinding: true }
    }
  }
  return s
}

/** Starts the agent; resolves `{ exitCode, timedOut, durationMs }` once it ends or its time limit kills it. */
export function start ({ workspace, prompt, model, effort, timeLimitMs, transcriptFile, repoRoot, sandbox, denyPaths }) {
  const args = [
    '-p', prompt,
    '--model', model,
    '--effort', effort,
    '--setting-sources', 'project',
    '--settings', JSON.stringify(settings({ workspace, repoRoot, sandbox, denyPaths })),
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--no-session-persistence',
    '--output-format', 'stream-json', '--verbose'
  ]
  const started = Date.now()
  const out = createWriteStream(transcriptFile)
  const child = spawn('claude', args, { cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  child.stdout.pipe(out)
  let stderr = ''
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000) })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
  }, timeLimitMs)
  return new Promise((resolve) => {
    child.on('close', (exitCode) => {
      clearTimeout(timer)
      // A stack or mock the agent left running in the background would hold the ports the grader needs.
      try { process.kill(-child.pid, 'SIGTERM') } catch {}
      out.end(() => resolve({ exitCode, timedOut, durationMs: Date.now() - started, stderr }))
    })
  })
}

/** The common log: what the agent was, what it touched, and how the session ended. */
export function summarize (text) {
  const log = { init: null, toolCalls: [], result: null }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let e
    try { e = JSON.parse(line) } catch { continue }
    if (e.type === 'system' && e.subtype === 'init') {
      log.init = {
        model: e.model,
        agentVersion: e.claude_code_version,
        apiKeySource: e.apiKeySource,
        cwd: e.cwd,
        skills: e.skills || [],
        mcpServers: (e.mcp_servers || []).map((m) => m.name || m),
        permissionMode: e.permissionMode
      }
    }
    if (e.type === 'assistant') {
      for (const c of (e.message && e.message.content) || []) {
        if (c.type === 'tool_use') log.toolCalls.push({ tool: c.name, input: c.input })
      }
    }
    if (e.type === 'result') {
      log.result = {
        subtype: e.subtype,
        isError: e.is_error,
        turns: e.num_turns,
        costUsd: e.total_cost_usd,
        durationMs: e.duration_ms,
        usage: e.usage
      }
    }
  }
  return log
}
