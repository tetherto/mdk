/**
 * Fails a run that saw what a partner cannot: the eval folder or its keys (here or in the public mirror), the private
 * repository, the developer's own Claude config, or a session that was not the pinned, isolated agent.
 */

import { execFileSync } from 'node:child_process'

const FORBIDDEN = [
  { re: /coding-agent-eval/i, why: 'the eval folder' }
]

// The one repository a partner can see, and the remotes read for the private one.
const PUBLIC_REPO = 'mdk'
const REMOTES = ['origin', 'upstream']

/**
 * The private repository's name, read from the `origin` and `upstream` remotes of the checkout at `dir` rather than
 * written here: this tree is promoted to the public repo, which must not carry the name. In CI, `origin` is the private
 * repo; locally, a fork with another name needs `upstream` pointing at it. Other remotes are ignored, so a remote added
 * for another repo is never taken for it. Throws when there is none, so a leak check never runs without it.
 */
export function privateRepoNames (dir) {
  const names = new Set()
  for (const remote of REMOTES) {
    let url
    try {
      url = execFileSync('git', ['-C', dir, 'remote', 'get-url', remote], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch { continue }
    const name = url.match(/([^/:]+?)(?:\.git)?\/?$/)?.[1]
    if (name && name !== PUBLIC_REPO) names.add(name)
  }
  if (!names.size) throw new Error(`ERR_EVAL_PRIVATE_REPO_UNKNOWN: no origin or upstream remote of ${dir} names the private repository`)
  return [...names].sort()
}

/**
 * Every tool call whose input or tool result names something forbidden (eval folder, private repo, repo checkout,
 * user's `.claude` tree, or sibling workspaces/transcripts under `WORK_ROOT`), plus pinned model/version/MCP checks.
 */
export function findLeaks (log, { model, agentVersion, repoRoot, privateRepos, home, workspace, workRoot, transcript = '' }) {
  if (!privateRepos?.length) throw new Error('ERR_EVAL_PRIVATE_REPO_UNKNOWN: findLeaks needs privateRepos (see privateRepoNames)')
  const leaks = []
  if (!log.init) return ['no session start in the transcript']
  if (log.init.model !== model) leaks.push(`model ${log.init.model}, pinned ${model}`)
  if (agentVersion && log.init.agentVersion && log.init.agentVersion !== agentVersion) {
    leaks.push(`agent ${log.init.agentVersion}, pinned ${agentVersion}`)
  }
  if (log.init.apiKeySource && log.init.apiKeySource !== 'none') leaks.push(`ran on an API key (${log.init.apiKeySource}), not a login`)
  if (log.init.mcpServers.length) leaks.push(`MCP servers loaded: ${log.init.mcpServers.join(', ')}`)

  const ownWs = log.init.cwd || workspace
  const ownProject = `${home}/.claude/projects/${ownWs.replace(/[^a-zA-Z0-9]/g, '-')}`
  const scrub = (raw) => raw
    .replace(new RegExp(`${escape(ownProject)}(?![-_.a-zA-Z0-9])`, 'g'), '<project>')
    .replace(new RegExp(`${escape(ownWs)}(?![-_.a-zA-Z0-9])`, 'g'), '<workspace>')

  const forbidden = [
    ...FORBIDDEN,
    ...privateRepos.map((name) => ({ re: new RegExp(escape(name), 'i'), why: 'the private repository' })),
    { re: new RegExp(escape(repoRoot)), why: 'the repo checkout' },
    { re: new RegExp(`${escape(home)}/\\.claude`), why: "the developer's Claude config, or another run's project folder" },
    ...(workRoot ? [{ re: new RegExp(escape(workRoot)), why: 'a sibling run workspace, transcript, or eval cache' }] : []),
    { re: /[/\\]mdk-eval(?:[/\\]|$)/, why: 'another eval workspace or transcript under mdk-eval' }
  ]

  for (const call of log.toolCalls) {
    const text = scrub(JSON.stringify(call.input || {}))
    for (const f of forbidden) {
      if (f.re.test(text)) leaks.push(`${call.tool} touched ${f.why}: ${text.slice(0, 200)}`)
    }
  }
  for (const rawLine of transcript.split('\n')) {
    if (!rawLine.includes('"tool_result"')) continue
    const line = scrub(rawLine)
    for (const f of forbidden) {
      const at = line.search(f.re)
      if (at < 0) continue
      leaks.push(`a tool result showed ${f.why}: …${line.slice(Math.max(0, at - 80), at + 120)}…`)
      break
    }
  }
  return leaks
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
