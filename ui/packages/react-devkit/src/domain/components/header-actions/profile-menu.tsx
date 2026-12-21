import { cn, DropdownMenu, SimpleTooltip, UserAvatarIcon } from '@primitives'
import type { JSX, ReactNode } from 'react'
import { useRef, useState } from 'react'

const hasIdentity = (identity: ProfileMenuIdentity | undefined): identity is ProfileMenuIdentity =>
  identity !== undefined && Boolean(identity.name || identity.primary || identity.role)

/** The gap between the menu and the bottom of the header (or the trigger, outside one). */
const MENU_GAP = 8

/**
 * How far below the trigger the menu opens: 8px below the bottom of the
 * AppHeader row the trigger sits in, whatever that row's height, measured when
 * the menu opens. On a phone the header's stats drop to a second row under the
 * trigger's; the menu opens under the trigger's row, not under the stats.
 * Outside an AppHeader, 8px below the trigger.
 */
const menuOffsetFor = (trigger: HTMLElement | null): number => {
  const header = trigger?.closest('.mdk-app-header')
  if (!trigger || !header) return MENU_GAP
  const triggerBottom = trigger.getBoundingClientRect().bottom
  const main = header.querySelector(':scope > .mdk-app-header__main')
  const mainTop = main?.getBoundingClientRect().top
  const rowBottom =
    mainTop !== undefined && mainTop >= triggerBottom
      ? mainTop
      : header.getBoundingClientRect().bottom
  return Math.max(0, rowBottom - triggerBottom) + MENU_GAP
}

/** The footer only shows details, so choosing it must not close the menu. */
const keepMenuOpen = (event: Event): void => event.preventDefault()

export type ProfileMenuItem = {
  /** Item text; also used as the React key, so keep it unique within `items` */
  label: string
  /** Called when the item is chosen by click or keyboard */
  onSelect: () => void
  /** Render as a destructive action (red). */
  danger?: boolean
  /** Optional leading icon. */
  icon?: ReactNode
  /** Optional secondary line under the label (e.g. "Current: Europe/Podgorica"). */
  description?: ReactNode
  /**
   * Optional small line above the label, naming what the label shows (e.g.
   * "Timezone" over "America/Campo_Grande"). The label is then the emphasized line.
   */
  overline?: ReactNode
  /** Disable the menu item. */
  disabled?: boolean
}

/** Who is signed in. Each line is optional; a line that is not given is not rendered. */
export type ProfileMenuIdentity = {
  /** Display name, shown first in the muted color */
  name?: ReactNode
  /** The emphasized line, e.g. the signed-in email or login */
  primary?: ReactNode
  /** Role label, shown last in the muted color */
  role?: ReactNode
  /**
   * Override the row's leading icon
   * @default <UserAvatarIcon />
   */
  icon?: ReactNode
}

export type ProfileMenuProps = {
  /** Items rendered in the dropdown, top-to-bottom. */
  items: ProfileMenuItem[]
  /** Optional user label rendered at the top of the dropdown (e.g. an email). */
  user?: ReactNode
  /**
   * Signed-in identity rendered as the menu's first row: the avatar icon, then
   * the name, email and role lines. It is information only, so it is not a menu
   * item and takes no focus. Wins over `user` when both are given.
   */
  identity?: ProfileMenuIdentity
  /**
   * Optional content rendered at the bottom of the dropdown, under a separator
   * (e.g. the app's version and build). Choosing it runs nothing.
   */
  footer?: ReactNode
  /**
   * Optional detail shown in a tooltip beside the footer (e.g. branch, commit
   * and build time). With it, the footer joins the menu's arrow-key order, so
   * keyboard users can reach it and read the tooltip; choosing it keeps the menu open.
   */
  footerDetails?: ReactNode
  /**
   * Override the trigger icon — defaults to the user-avatar icon.
   * @default <UserAvatarIcon />
   */
  icon?: ReactNode
  /**
   * Accessible label for the trigger button.
   * @default "Profile menu"
   */
  label?: string
  /** Additional class names */
  className?: string
}

/**
 * Top-bar profile dropdown. Wraps the core DropdownMenu primitive with the
 * user-avatar icon as the trigger. Items are caller-provided so the menu
 * surface stays application-driven.
 *
 * @category dashboard
 * @domain mining-operations
 * @tier agent-ready
 * @kernelCapability session-management
 */
export const ProfileMenu = ({
  items,
  user,
  identity,
  footer,
  footerDetails,
  icon,
  label = 'Profile menu',
  className,
}: ProfileMenuProps): JSX.Element => {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [menuOffset, setMenuOffset] = useState(MENU_GAP)

  return (
    <DropdownMenu.Root
      onOpenChange={(open) => {
        if (open) setMenuOffset(menuOffsetFor(triggerRef.current))
      }}
    >
      <DropdownMenu.Trigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label={label}
          className={cn('mdk-header-action-button', 'mdk-profile-menu__trigger', className)}
        >
          <span className="mdk-header-action-button__icon">{icon ?? <UserAvatarIcon />}</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align="end"
        sideOffset={menuOffset}
        className="mdk-profile-menu__content"
      >
        {hasIdentity(identity) ? (
          <DropdownMenu.Label className="mdk-profile-menu__identity">
            <span className="mdk-profile-menu__identity-icon" aria-hidden="true">
              {identity.icon ?? <UserAvatarIcon />}
            </span>
            <span className="mdk-profile-menu__identity-lines">
              {identity.name ? (
                <span className="mdk-profile-menu__identity-name">{identity.name}</span>
              ) : null}
              {identity.primary ? (
                <span className="mdk-profile-menu__identity-primary">{identity.primary}</span>
              ) : null}
              {identity.role ? (
                <span className="mdk-profile-menu__identity-role">{identity.role}</span>
              ) : null}
            </span>
          </DropdownMenu.Label>
        ) : user ? (
          <DropdownMenu.Label className="mdk-profile-menu__user">{user}</DropdownMenu.Label>
        ) : null}
        {items.map((item) => (
          <DropdownMenu.Item
            key={item.label}
            disabled={item.disabled}
            onSelect={item.onSelect}
            className={cn(
              'mdk-profile-menu__item',
              item.description || item.overline ? 'mdk-profile-menu__item--two-line' : null,
              item.overline ? 'mdk-profile-menu__item--with-overline' : null,
              item.danger ? 'mdk-profile-menu__item--danger' : null,
            )}
          >
            {item.icon ? <span className="mdk-profile-menu__item-icon">{item.icon}</span> : null}
            <span className="mdk-profile-menu__item-body">
              {item.overline ? (
                <span className="mdk-profile-menu__item-overline">{item.overline}</span>
              ) : null}
              <span className="mdk-profile-menu__item-label">{item.label}</span>
              {item.description ? (
                <span className="mdk-profile-menu__item-description">{item.description}</span>
              ) : null}
            </span>
          </DropdownMenu.Item>
        ))}
        {footer ? (
          <>
            <DropdownMenu.Separator />
            {footerDetails ? (
              // Left, not top: the footer is the menu's last line, so a tooltip
              // above it would cover the items.
              <SimpleTooltip
                side="left"
                className="mdk-profile-menu__footer-tooltip"
                content={footerDetails}
              >
                <DropdownMenu.Item
                  className="mdk-profile-menu__footer mdk-profile-menu__footer--with-details"
                  onSelect={keepMenuOpen}
                >
                  {footer}
                </DropdownMenu.Item>
              </SimpleTooltip>
            ) : (
              <div className="mdk-profile-menu__footer">{footer}</div>
            )}
          </>
        ) : null}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}

ProfileMenu.displayName = 'ProfileMenu'
