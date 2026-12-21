import { describe, expect, it } from 'vitest'

import {
  choiceLabel,
  controlsUnsupportedMessage,
  describeCommandResult,
  type PowerChoice,
} from '../power-commands'

const LOW: PowerChoice = { kind: 'mode', mode: 'low' }
const EIGHTY: PowerChoice = { kind: 'pct', pct: 80 }

describe('choiceLabel', () => {
  it('names a mode and a percentage', () => {
    expect(choiceLabel(LOW)).toBe('Low')
    expect(choiceLabel(EIGHTY)).toBe('80%')
  })
})

describe('controlsUnsupportedMessage', () => {
  it('names a container by default, or the unit given', () => {
    expect(controlsUnsupportedMessage()).toBe('Controls are not supported on this container.')
    expect(controlsUnsupportedMessage('mining group')).toBe(
      'Controls are not supported on this mining group.',
    )
  })
})

describe('describeCommandResult', () => {
  it('counts the miners the command went to', () => {
    expect(describeCommandResult({ accepted: true, minerCount: 18 }, 'Container 1', LOW)).toEqual({
      variant: 'success',
      title: 'Container 1 set to Low',
      description: 'Sent to 18 miners.',
    })
  })

  it('says one miner in the singular', () => {
    expect(
      describeCommandResult({ accepted: true, minerCount: 1 }, 'WM1101', EIGHTY).description,
    ).toBe('Sent to 1 miner.')
  })

  it('warns when the command was not accepted', () => {
    expect(
      describeCommandResult({ accepted: false, minerCount: 0 }, 'Container 4', EIGHTY),
    ).toEqual({
      variant: 'warning',
      title: 'Container 4: nothing changed',
      description: 'No online miner accepts 80%.',
    })
  })

  it('warns when the command was accepted but no miner took it', () => {
    expect(describeCommandResult({ accepted: true, minerCount: 0 }, 'Container 4', LOW)).toEqual({
      variant: 'warning',
      title: 'Container 4: nothing changed',
      description: 'No online miner accepts Low.',
    })
  })
})
