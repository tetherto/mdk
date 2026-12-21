// The coding-agent eval release gate, run by `npm run release:check -- <version>` (CI passes a version on
// release/x.y.z branches only, so develop is never gated). It reads the results the eval commits under
// test/coding-agent-eval/; it never runs the eval.
//
// From pin.json's gate.fromMinor on:
//   - a new minor (x.y with y > 0) needs the previous minor's results/<x.y-1>/scorecard.json
//   - a prerelease (an RC) or a new major needs gate.rc.scoredReleases scorecards on the current pin (tier, agent,
//     agent version, model, effort, run counts) and one task set, the latest at or above the gate.rc pass rates
// A new major's previous minor is not checked: which 0.x minor shipped last needs git tags, which CI's shallow
// checkout does not have. The RC rule above is what gates it.
//
// Returns problem lines; a missing eval, or an unreadable pin.json or scorecard, is a problem, never a throw.

import fs from 'node:fs'
import path from 'node:path'

const EVAL_DIR = 'test/coding-agent-eval'
const MINOR_RE = /^(\d+)\.(\d+)$/

const parseMinor = (m) => m.match(MINOR_RE).slice(1).map(Number)
const compareMinors = (a, b) => {
  const [x, y] = parseMinor(a)
  const [p, q] = parseMinor(b)
  return x - p || y - q
}
const RATE_RE = /^\d+\/\d+$/
const rate = (score) => {
  if (!RATE_RE.test(String(score))) return 0
  const [passed, of] = String(score).split('/').map(Number)
  return Number.isFinite(passed) && Number.isFinite(of) && of > 0 ? passed / of : 0
}

function readScorecards(resultsDir, problems) {
  if (!fs.existsSync(resultsDir)) return []
  const cards = []
  for (const minor of fs.readdirSync(resultsDir).filter((m) => MINOR_RE.test(m)).sort(compareMinors)) {
    const file = path.join(resultsDir, minor, 'scorecard.json')
    if (!fs.existsSync(file)) continue
    try {
      const card = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!card.pin || !RATE_RE.test(card.architecture) || !RATE_RE.test(card.build) || !RATE_RE.test(card.deploy) ||
          typeof card.taskSet !== 'string' || !card.taskSet) {
        throw new Error('missing or invalid pin, taskSet, or scores')
      }
      cards.push({ minor, card })
    } catch (err) {
      problems.push(`eval\t${EVAL_DIR}/results/${minor}/scorecard.json\tunreadable: ${err.message}`)
    }
  }
  return cards
}

/** pin.json's gate and the pinned agent, or an Error naming what is wrong with it. */
function readPin(evalDir) {
  try {
    const { gate, tiers, runsPerTask, passOn, deploy } = JSON.parse(fs.readFileSync(path.join(evalDir, 'pin.json'), 'utf8'))
    const pin = tiers?.[gate?.tier]?.[gate?.agent]
    if (!pin) throw new Error(`no tiers.${gate?.tier}.${gate?.agent}`)
    if (!Number.isInteger(runsPerTask) || runsPerTask < 1) throw new Error(`runsPerTask must be a positive integer, got ${runsPerTask}`)
    if (!Number.isInteger(passOn) || passOn < 1 || passOn > runsPerTask) throw new Error(`passOn must be between 1 and runsPerTask, got ${passOn}`)
    if (!Number.isInteger(deploy?.runsPerTask) || deploy.runsPerTask < 1) throw new Error(`deploy.runsPerTask must be a positive integer, got ${deploy?.runsPerTask}`)
    if (!Number.isInteger(deploy?.passOn) || deploy.passOn < 1 || deploy.passOn > deploy.runsPerTask) {
      throw new Error(`deploy.passOn must be between 1 and deploy.runsPerTask, got ${deploy?.passOn}`)
    }
    if (!MINOR_RE.test(gate.fromMinor ?? '')) throw new Error(`gate.fromMinor must be "x.y", got ${gate.fromMinor}`)
    const { architecture, build, deploy: deployGate, scoredReleases } = gate.rc ?? {}
    if (!RATE_RE.test(architecture) || !RATE_RE.test(build) || !RATE_RE.test(deployGate)) {
      throw new Error('gate.rc.architecture, .build, and .deploy must be "passed/of"')
    }
    if (!Number.isInteger(scoredReleases) || scoredReleases < 1) throw new Error('gate.rc.scoredReleases must be a positive integer')
    return { gate, pin, runsPerTask, passOn, deploy }
  } catch (err) {
    return err
  }
}

export function evalGate(target, cwd) {
  const evalDir = path.join(cwd, EVAL_DIR)
  const read = readPin(evalDir)
  if (read instanceof Error) return [`eval\t${EVAL_DIR}/pin.json\tunreadable, so the release cannot be gated: ${read.message}`]
  const { gate, pin, runsPerTask, passOn, deploy } = read
  const problems = []
  const hasPinnedRunCounts = (card) =>
    card.pin.runsPerTask === runsPerTask && card.pin.passOn === passOn &&
    card.pin.deploy?.runsPerTask === deploy.runsPerTask && card.pin.deploy?.passOn === deploy.passOn

  const [x, y] = target.split('-')[0].split('.').map(Number)
  if (compareMinors(`${x}.${y}`, gate.fromMinor) < 0) return []
  const cards = readScorecards(path.join(evalDir, 'results'), problems)

  if (y > 0) {
    const previous = `${x}.${y - 1}`
    const prevCard = cards.find((c) => c.minor === previous)
    if (!prevCard) {
      problems.push(`eval\t${EVAL_DIR}/results/${previous}\t${previous} has no coding-agent eval results; run the eval for it before releasing ${x}.${y}`)
    } else if (!hasPinnedRunCounts(prevCard.card)) {
      problems.push(
        `eval\t${EVAL_DIR}/results/${previous}\t${previous} used runsPerTask=${prevCard.card.pin.runsPerTask}, passOn=${prevCard.card.pin.passOn}, ` +
        `deploy=${prevCard.card.pin.deploy?.runsPerTask}/${prevCard.card.pin.deploy?.passOn}; ` +
        `pin.json requires ${runsPerTask}/${passOn} and deploy ${deploy.runsPerTask}/${deploy.passOn}`
      )
    }
  }

  if (target.includes('-') || y === 0) {
    const onPin = cards.filter(({ card }) =>
      card.pin.tier === gate.tier && card.pin.agent === gate.agent && card.pin.agentVersion === pin.agentVersion &&
      card.pin.model === pin.model && card.pin.effort === pin.effort && hasPinnedRunCounts(card))
    const latest = onPin.at(-1)
    // A trend only compares like with like: the latest scorecard's task set, on today's pin.
    const trend = latest ? onPin.filter(({ card }) => card.taskSet === latest.card.taskSet) : []
    if (trend.length < gate.rc.scoredReleases) {
      problems.push(`eval\t${EVAL_DIR}/results\t${trend.length} scored release(s) on the current pin and task set; ${target} needs ${gate.rc.scoredReleases}`)
    }
    if (latest) {
      const denom = (s) => {
        const m = String(s || '').match(/^\d+\/(\d+)$/)
        return m ? Number(m[1]) : 0
      }
      const { architecture, build, deploy: deployScore } = latest.card
      if (
        denom(architecture) < denom(gate.rc.architecture) ||
        denom(build) < denom(gate.rc.build) ||
        denom(deployScore) < denom(gate.rc.deploy) ||
        rate(architecture) < rate(gate.rc.architecture) ||
        rate(build) < rate(gate.rc.build) ||
        rate(deployScore) < rate(gate.rc.deploy)
      ) {
        problems.push(
          `eval\t${EVAL_DIR}/results/${latest.minor}\tlatest score is architecture ${architecture}, build ${build}, deploy ${deployScore}; ` +
          `${target} needs ${gate.rc.architecture}, ${gate.rc.build}, and ${gate.rc.deploy}`
        )
      }
    }
  }
  return problems
}
