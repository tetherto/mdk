import { Button, cn, Input, Slider } from '@primitives'
import type { PowerAdjustment } from '../../../hooks/use-power-adjustment'
import type { PowerSelection } from '../../../hooks/use-power-selection'
import type { ContainerMiner, LayoutView } from '../../../utils/container-layout'
import { socketStateOf } from '../../../utils/container-layout'
import { formatCount, formatPercent } from '../../../utils/device-utils'
import { PCT_MIN, pctTicksOf, selectionByRack } from '../../../utils/power-adjustment'
import { ConfirmPowerDialog } from '../confirm-power-dialog'
import {
  COMMANDS_OFF_MESSAGE,
  controlsUnsupportedMessage,
  POWER_TARGET_KINDS,
} from '../power-commands'
import { PanelHint, PanelSection } from '../side-panel'

import './styles.scss'

const PICK_PROMPT = 'Pick sockets on the grid (offline ones cannot be picked).'

export type PowerAdjustmentPanelProps<TMiner extends ContainerMiner = ContainerMiner> = {
  /** The miners picked on the grid, from `usePowerSelection`. */
  selection: PowerSelection<TMiner>
  /** The panel's state, from `usePowerAdjustment`. */
  adjustment: PowerAdjustment
  /**
   * The container the picked sockets sit in. Given one, the panel lists the
   * selection rack by rack — which is how an operator checks that what they
   * are about to command is what they meant to pick.
   */
  layout?: LayoutView<TMiner>
  /**
   * What the operator calls this unit, for the message shown when it has no
   * controls. Whether it has any is `adjustment.controlsUnsupported`, which
   * comes from the hook — the panel does not take that separately, so it
   * cannot claim one thing while the hook does another.
   * @default 'container'
   */
  unitNoun?: string
  /** Additional class names. */
  className?: string
}

/**
 * The power percentage of the picked miners, as sections of a `SidePanel`: a
 * number field and a slider kept in step, Apply behind a confirmation, and the
 * picked sockets listed by rack.
 *
 * Fully controlled — pair it with `usePowerSelection` and `usePowerAdjustment`,
 * which own the state machine, so the panel itself holds nothing and needs no
 * transport. Select all / Deselect all belong beside the grid they act on, in
 * the `Workbench`'s actions, not here.
 *
 * @category actions
 * @domain mining-operations
 * @kernelCapability device-management
 * @tier agent-ready
 */
export const PowerAdjustmentPanel = <TMiner extends ContainerMiner = ContainerMiner>({
  selection,
  adjustment,
  layout,
  unitNoun,
  className,
}: PowerAdjustmentPanelProps<TMiner>) => {
  const count = selection.miners.length

  // Picking sockets is only worth doing to command them, so on a unit with no
  // controls the whole working surface goes rather than being greyed out —
  // slider, field and Apply alike.
  if (adjustment.controlsUnsupported) {
    return (
      <PanelSection
        title="Power Controls"
        className={cn('mdk-power-panel', 'mdk-power-panel--unsupported', className)}
      >
        <PanelHint>{controlsUnsupportedMessage(unitNoun)}</PanelHint>
      </PanelSection>
    )
  }

  const groups = layout === undefined ? [] : selectionByRack(layout, selection.ids)

  return (
    <>
      <PanelSection title="Power Controls" className={cn('mdk-power-panel', className)}>
        <label className="mdk-power-panel__field">
          <span>Manual Input</span>
          <Input
            type="number"
            min={PCT_MIN}
            max={adjustment.maxPct}
            value={adjustment.fieldText}
            onChange={(event) => adjustment.onFieldChange(event.target.value)}
            onBlur={adjustment.onFieldBlur}
            suffix="%"
            wrapperClassName="mdk-power-panel__input"
          />
        </label>
        <div className="mdk-power-panel__scale">
          <Slider.Root
            className="mdk-power-panel__slider"
            min={PCT_MIN}
            max={adjustment.maxPct}
            step={1}
            value={[adjustment.pct]}
            onValueChange={([next]) => adjustment.onSlide(next ?? adjustment.pct)}
          >
            <Slider.Track className="mdk-power-panel__slider-track">
              <Slider.Range className="mdk-power-panel__slider-range" />
            </Slider.Track>
            <Slider.Thumb className="mdk-power-panel__slider-thumb" aria-label="Power percentage" />
          </Slider.Root>
          {/* The field and the thumb already say the value; these only scale the
              bar, so a screen reader is better off skipping them. */}
          <div className="mdk-power-panel__ticks" aria-hidden="true">
            {pctTicksOf(adjustment.maxPct).map((tick) => (
              <span key={tick}>{formatPercent(tick)}</span>
            ))}
          </div>
        </div>
        <Button
          variant="primary"
          className="mdk-power-panel__apply"
          disabled={!adjustment.canApply}
          loading={adjustment.sending}
          onClick={adjustment.onApply}
        >
          Apply
        </Button>
        {adjustment.commandsOff ? <PanelHint>{COMMANDS_OFF_MESSAGE}</PanelHint> : null}
      </PanelSection>
      {layout === undefined ? null : (
        <PanelSection
          title={`Selected ${formatCount(count, 'socket')} from ${layout.container.name}`}
        >
          {groups.length === 0 ? (
            <PanelHint>{PICK_PROMPT}</PanelHint>
          ) : (
            groups.map((group) => (
              <div key={group.rack} className="mdk-power-panel__rack">
                <span>{group.rack}</span>
                <ul className="mdk-power-panel__chips">
                  {group.miners.map((miner) => (
                    <li key={miner.id} className="mdk-power-panel__chip">
                      <span
                        className="mdk-power-panel__dot"
                        data-state={socketStateOf(miner)}
                        aria-hidden="true"
                      />
                      Socket: {miner.position}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </PanelSection>
      )}
      <ConfirmPowerDialog
        choice={adjustment.pending}
        targetName={adjustment.name}
        targetKind={POWER_TARGET_KINDS.MINERS}
        onConfirm={adjustment.onConfirm}
        onCancel={adjustment.onCancel}
      />
    </>
  )
}

PowerAdjustmentPanel.displayName = 'PowerAdjustmentPanel'
