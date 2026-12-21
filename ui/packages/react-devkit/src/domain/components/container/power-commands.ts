import type { ToastVariant } from '@primitives'
import type { ContainerPowerMode } from '../../utils/container-layout'
import { POWER_MODE_LABELS } from '../../utils/container-layout'
import { formatCount, formatPercent } from '../../utils/device-utils'

/**
 * The power percentages the controls offer, highest first.
 *
 * @category actions
 * @domain mining-operations
 * @tier advanced
 */
export const POWER_PCT_OPTIONS = [100, 90, 80, 70, 60, 50] as const

/**
 * Shown wherever a power control is off because the site has commands
 * disabled — a read-only demo, or an operator without the right.
 *
 * @category actions
 * @domain mining-operations
 * @tier advanced
 */
export const COMMANDS_OFF_MESSAGE = 'Commands are off on this site.'

/**
 * What an operator calls the thing a card or a panel is about, when the
 * devkit has to put it in a sentence.
 *
 * Deliberately a plain string and not a union: a deployment may group miners
 * into pods, shelters or sheds, and the devkit has no business enumerating
 * what a site calls its own hardware.
 *
 * @category actions
 * @domain mining-operations
 * @tier advanced
 */
export const DEFAULT_UNIT_NOUN = 'container'

/**
 * Shown where power controls would be on a unit that has none at all — a
 * mining group, say, as opposed to a container.
 *
 * Worded apart from {@link COMMANDS_OFF_MESSAGE} because the two are different
 * claims: commands being off is a setting that the next config poll may
 * reverse, while an unsupported unit will never gain controls. A site that has
 * both says only this one, as the narrower "off right now" would read as
 * though waiting might help.
 *
 * @category misc
 * @domain mining-operations
 * @tier advanced
 */
export const controlsUnsupportedMessage = (unitNoun: string = DEFAULT_UNIT_NOUN): string =>
  `Controls are not supported on this ${unitNoun}.`

/**
 * What a power command acts on: a whole container, or miners picked one by
 * one. The confirmation words each differently.
 *
 * @category actions
 * @domain mining-operations
 * @tier advanced
 */
export const POWER_TARGET_KINDS = { CONTAINER: 'container', MINERS: 'miners' } as const
export type PowerTargetKind = (typeof POWER_TARGET_KINDS)[keyof typeof POWER_TARGET_KINDS]

/** One power setting an operator picks: a mode, or a percentage. */
export type PowerChoice = { kind: 'mode'; mode: ContainerPowerMode } | { kind: 'pct'; pct: number }

export const choiceLabel = (choice: PowerChoice): string =>
  choice.kind === 'mode' ? POWER_MODE_LABELS[choice.mode] : formatPercent(choice.pct)

/**
 * What a command acts on: a whole container, or exactly the miners the
 * operator picked. It travels with the choice so a consumer dispatches the
 * set the confirmation named, rather than closing over a selection that may
 * have moved on between Apply and the click.
 */
export type PowerTarget =
  | { kind: typeof POWER_TARGET_KINDS.CONTAINER }
  | { kind: typeof POWER_TARGET_KINDS.MINERS; minerIds: string[] }

/**
 * How a command is dispatched. The devkit owns the state machine around a
 * power command but never the transport: the consumer passes this, wired to
 * its own client.
 */
export type PowerCommand = {
  send: (choice: PowerChoice, target: PowerTarget) => void
  /** True while a command is on its way, so the controls can hold still. */
  sending: boolean
}

/** What a command route reports back, as much of it as the wording needs. */
export type PowerCommandResult = {
  accepted: boolean
  /** How many miners actually took the setting. */
  minerCount: number
}

/** A toast's worth of feedback, in the devkit's notification variants. */
export type CommandFeedback = {
  variant: ToastVariant
  title: string
  description: string
}

/**
 * What an operator is told after a command. A command no miner took (all
 * offline, or none supports the setting) is not an error, but it changed
 * nothing, so it says so rather than reporting a success that did not happen.
 */
export const describeCommandResult = (
  result: PowerCommandResult,
  targetName: string,
  choice: PowerChoice,
): CommandFeedback => {
  const label = choiceLabel(choice)
  if (!result.accepted || result.minerCount === 0) {
    return {
      variant: 'warning',
      title: `${targetName}: nothing changed`,
      description: `No online miner accepts ${label}.`,
    }
  }
  return {
    variant: 'success',
    title: `${targetName} set to ${label}`,
    description: `Sent to ${formatCount(result.minerCount, 'miner')}.`,
  }
}
