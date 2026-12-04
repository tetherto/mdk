import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { PowerCommand } from '../power-commands'
import { COMMANDS_OFF_MESSAGE } from '../power-commands'
import { PowerCommandControls } from '../power-command-controls'

const MODES = ['sleep', 'low', 'normal', 'high'] as const

const idle = (): PowerCommand => ({ send: vi.fn(), sending: false })

const renderControls = (overrides: Partial<Parameters<typeof PowerCommandControls>[0]> = {}) => {
  const command = overrides.command ?? idle()
  const utils = render(
    <PowerCommandControls
      targetName="Container 1"
      supportedPowerModes={[...MODES]}
      currentMode="normal"
      currentPct={80}
      commandsEnabled
      {...overrides}
      command={command}
    />,
  )
  return { ...utils, command }
}

const modeTrigger = () => screen.getByRole('combobox', { name: 'Set power mode of Container 1' })
const pctTrigger = () =>
  screen.getByRole('combobox', { name: 'Set power percentage of Container 1' })

describe('PowerCommandControls', () => {
  it('drops the percentage select where the view sets percentages elsewhere', () => {
    // A power-adjustment panel sets the percentage with a slider; offering a
    // select beside it gives the operator two controls for one setting, which
    // can disagree about what is staged.
    renderControls({ withPct: false })

    expect(screen.getByRole('combobox', { name: /Set power mode/ })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /Set power percentage/ })).not.toBeInTheDocument()
  })

  it('labels both selects by what they set and on which target', () => {
    renderControls()

    expect(modeTrigger()).toBeInTheDocument()
    expect(pctTrigger()).toBeInTheDocument()
  })

  it('shows the placeholder rather than a value: these pick a command, not a field', () => {
    renderControls()

    expect(modeTrigger()).toHaveTextContent('Set Power Mode')
    expect(pctTrigger()).toHaveTextContent('Set Power %')
  })

  it('turns both off and explains why when the site has commands disabled', () => {
    const { container } = renderControls({ commandsEnabled: false })

    expect(modeTrigger()).toBeDisabled()
    expect(pctTrigger()).toBeDisabled()

    // The mouse gets a title; everyone else gets the hint by aria-describedby.
    const wrapper = container.querySelector('.mdk-power-command-controls')
    expect(wrapper).toHaveAttribute('title', COMMANDS_OFF_MESSAGE)
    expect(wrapper).toHaveClass('mdk-power-command-controls--disabled')

    const hintId = modeTrigger().getAttribute('aria-describedby')
    expect(hintId).toBeTruthy()
    expect(document.getElementById(hintId as string)).toHaveTextContent(COMMANDS_OFF_MESSAGE)
  })

  it('treats an unknown config as off, so it never looks live then rejects the first pick', () => {
    renderControls({ commandsEnabled: undefined })

    expect(modeTrigger()).toBeDisabled()
    expect(pctTrigger()).toBeDisabled()
  })

  it('holds still while a command is on its way', () => {
    renderControls({ command: { send: vi.fn(), sending: true } })

    expect(modeTrigger()).toBeDisabled()
    expect(pctTrigger()).toBeDisabled()
  })

  it('disables the mode select on its own when the vendor supports none', () => {
    renderControls({ supportedPowerModes: [] })

    expect(modeTrigger()).toBeDisabled()
    expect(pctTrigger()).toBeEnabled()
  })

  it('confirms before sending, and sends only on Apply', async () => {
    const { command } = renderControls()

    await userEvent.click(pctTrigger())
    await userEvent.click(await screen.findByRole('option', { name: /^70%/ }))

    // Nothing is sent yet: the dialog stands between the pick and the miners.
    expect(command.send).not.toHaveBeenCalled()
    expect(screen.getByText('Set Container 1 to 70%?')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))

    expect(command.send).toHaveBeenCalledWith({ kind: 'pct', pct: 70 }, { kind: 'container' })
  })

  it('hands the target back with the choice, so the consumer sends to that', async () => {
    // Without this the consumer has to close over its own idea of the target
    // and hope it still matches the one the confirmation just named.
    const target = { kind: 'miners', minerIds: ['a', 'b'] } as const
    const { command } = renderControls({ target })

    await userEvent.click(pctTrigger())
    await userEvent.click(await screen.findByRole('option', { name: /^70%/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))

    expect(command.send).toHaveBeenCalledWith({ kind: 'pct', pct: 70 }, target)
  })

  it('words the confirmation from the target kind', async () => {
    renderControls({ target: { kind: 'miners', minerIds: ['a'] } })

    await userEvent.click(pctTrigger())
    await userEvent.click(await screen.findByRole('option', { name: /^70%/ }))

    // The container wording promises "every online miner in Container 1 that
    // supports it", which is a different and much larger blast radius.
    expect(screen.getByText('This applies right away to Container 1.')).toBeInTheDocument()
  })

  it('sends nothing when the confirmation is cancelled', async () => {
    const { command } = renderControls()

    await userEvent.click(pctTrigger())
    await userEvent.click(await screen.findByRole('option', { name: /^70%/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(command.send).not.toHaveBeenCalled()
  })

  it('drops an open confirmation when commands are turned off underneath it', async () => {
    const command = idle()
    const { rerender } = render(
      <PowerCommandControls
        targetName="Container 1"
        supportedPowerModes={[...MODES]}
        currentMode="normal"
        currentPct={80}
        commandsEnabled
        command={command}
      />,
    )

    await userEvent.click(pctTrigger())
    await userEvent.click(await screen.findByRole('option', { name: /^70%/ }))
    expect(screen.getByText('Set Container 1 to 70%?')).toBeInTheDocument()

    // A config refetch turns commands off while the dialog is open. Disabling
    // the selects does not reach the dialog, so it has to close itself.
    rerender(
      <PowerCommandControls
        targetName="Container 1"
        supportedPowerModes={[...MODES]}
        currentMode="normal"
        currentPct={80}
        commandsEnabled={false}
        command={command}
      />,
    )

    expect(screen.queryByText('Set Container 1 to 70%?')).not.toBeInTheDocument()
    expect(command.send).not.toHaveBeenCalled()
  })

  it('renders no controls at all on a unit that has none', async () => {
    const { container, command } = renderControls({ controlsSupported: false })

    expect(screen.queryAllByRole('combobox')).toHaveLength(0)
    expect(screen.getByText('Controls are not supported on this container.')).toBeInTheDocument()
    expect(container.querySelector('.mdk-power-command-controls--unsupported')).toBeInTheDocument()
    expect(command.send).not.toHaveBeenCalled()
  })

  it('calls the unit what the deployment calls it', () => {
    renderControls({ controlsSupported: false, unitNoun: 'group' })

    expect(screen.getByText('Controls are not supported on this group.')).toBeInTheDocument()
  })

  it('says only that controls are unsupported, never also that commands are off', () => {
    // Two reasons at once reads as though one of them might lift. This one
    // never does, so the narrower message would be misleading.
    renderControls({ controlsSupported: false, commandsEnabled: false })

    expect(screen.getByText('Controls are not supported on this container.')).toBeInTheDocument()
    expect(screen.queryByText(COMMANDS_OFF_MESSAGE)).not.toBeInTheDocument()
  })

  it('still disables rather than hides when the site merely has commands off', () => {
    // Regression guard: `commandsEnabled` is a setting that can come back on,
    // so its controls stay on screen. The two states must not converge.
    renderControls({ commandsEnabled: false })

    expect(screen.getAllByRole('combobox')).toHaveLength(2)
    expect(modeTrigger()).toBeDisabled()
  })

  it('marks the current setting in each list', async () => {
    renderControls()

    await userEvent.click(pctTrigger())

    expect(await screen.findByRole('option', { name: '80% (current)' })).toBeInTheDocument()
  })
})
