import type { ReactNode } from 'react'

/**
 * Whether a `ReactNode` renders anything. `null`, `undefined`, `false` and `''` render
 * nothing, so a conditional slot such as `action={canWire && <Button>Wire pool</Button>}`
 * leaves no empty wrapper behind. `0` still counts as content.
 *
 * @example
 * ```tsx
 * {hasContent(action) && <div className="mdk-empty-state__action">{action}</div>}
 * ```
 */
export const hasContent = (node: ReactNode): boolean =>
  node != null && node !== false && node !== ''
