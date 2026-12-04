import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@primitives'
import type { PowerChoice, PowerTargetKind } from '../power-commands'
import { choiceLabel, POWER_TARGET_KINDS } from '../power-commands'

// AlertDialogHeader takes no `bare` prop (DialogHeader does), so the modifier
// class is applied directly: the footer's top border is the one divider, and
// the header's own border plus bottom padding stacked a second line above it.
const DIALOG_HEADER_BARE_CLASS = 'mdk-dialog__header--bare'

// AlertDialogCancel ships `mdk-button--variant-outline`, a variant with no
// styles, so it renders as the browser's default button. Secondary is the
// devkit's styled cancel look.
const CANCEL_BUTTON_CLASS = 'mdk-button--variant-secondary'

export type ConfirmPowerDialogProps = {
  /** The setting waiting for a yes; `undefined` keeps the dialog closed. */
  choice: PowerChoice | undefined
  /** How the operator knows the target, e.g. "Container 1" or "6 miners". */
  targetName: string
  /** A whole container, or the miners picked one by one: the dialog words each. */
  targetKind: PowerTargetKind
  onConfirm: (choice: PowerChoice) => void
  onCancel: VoidFunction
}

/**
 * Asks before a power command, because it changes live miners right away. The
 * wording names the target and the setting, so the operator confirms what they
 * actually picked rather than an anonymous "Are you sure?".
 *
 * @category dialogs
 * @domain mining-operations
 * @kernelCapability device-management
 * @tier agent-ready
 */
export const ConfirmPowerDialog = ({
  choice,
  targetName,
  targetKind,
  onConfirm,
  onCancel,
}: ConfirmPowerDialogProps) => (
  <AlertDialog
    open={choice !== undefined}
    onOpenChange={(open) => {
      if (!open) onCancel()
    }}
  >
    {choice === undefined ? null : (
      <AlertDialogContent>
        <AlertDialogHeader className={DIALOG_HEADER_BARE_CLASS}>
          <AlertDialogTitle>
            Set {targetName} to {choiceLabel(choice)}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {targetKind === POWER_TARGET_KINDS.CONTAINER
              ? `This applies right away to every online miner in ${targetName} that supports it.`
              : `This applies right away to ${targetName}.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className={CANCEL_BUTTON_CLASS}>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => onConfirm(choice)}>Apply</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    )}
  </AlertDialog>
)

ConfirmPowerDialog.displayName = 'ConfirmPowerDialog'
