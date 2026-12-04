import { useAuth, useMdkAuth, useTimezone } from '@tetherto/mdk-react-adapter'
import {
  Dialog,
  DialogContent,
  ProfileMenu,
} from '@tetherto/mdk-react-devkit'
import { useMemo, useState } from 'react'

import { formatVersionLabel, getBuildInfo } from '../build-info'

// Read once: the build does not change while the page runs.
const BUILD_INFO = getBuildInfo()

const SUPPORTED_TIMEZONES: string[] = (() => {
  const intlAny = Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  try {
    const values = intlAny.supportedValuesOf?.('timeZone')
    if (Array.isArray(values) && values.length > 0) return values
  } catch {
    // fall through
  }
  return [
    'UTC',
    'Europe/London',
    'Europe/Berlin',
    'America/New_York',
    'America/Los_Angeles',
    'Asia/Tokyo',
  ]
})()

const formatRoleLabel = (role: string | undefined): string => {
  if (role === undefined || role === '') return 'User'
  if (role === '*') return 'Administrator'
  return role
    .split('_')
    .map((part) => (part.length > 0 ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(' ')
}

/**
 * The signed-in name from a Gateway access token: a JWT whose `sub` is the user
 * name. Read locally rather than through `GET /auth/me`, since the token is
 * already here and the menu needs no verified answer, only a label. Returns null
 * for a token that is not a JWT (the OAuth gateway's opaque tokens).
 */
const nameFromToken = (token: string): string | null => {
  const payload = token.split('.')[1]
  if (payload === undefined || payload === '') return null
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as { sub?: unknown }
    return typeof claims.sub === 'string' && claims.sub !== '' ? claims.sub : null
  } catch {
    return null
  }
}

// The account menu's glyphs, as the design draws them: 16px, a 1px stroke in
// the row's colour. Kept local; the devkit's icons are drawn at 1.5px.
const MenuGlyph = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <path d={d} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const USER_CIRCLE_PATH =
  'M3.73333 13.8667V13.3332C3.73333 11.5659 5.16602 10.1333 6.93333 10.1333H9.06667C10.834 10.1333 12.2667 11.5659 12.2667 13.3332V13.8667M8 3.73333C6.82179 3.73333 5.86667 4.68846 5.86667 5.86667C5.86667 7.04487 6.82179 8 8 8C9.17821 8 10.1333 7.04487 10.1333 5.86667C10.1333 4.68846 9.17821 3.73333 8 3.73333ZM8 15.4667C3.87627 15.4667 0.533333 12.1237 0.533333 8C0.533333 3.87627 3.87627 0.533333 8 0.533333C12.1237 0.533333 15.4667 3.87627 15.4667 8C15.4667 12.1237 12.1237 15.4667 8 15.4667Z'
const CLOCK_PATH =
  'M8 3.2V8L11.2 11.2M8 15.4667C3.87627 15.4667 0.533333 12.1237 0.533333 8C0.533333 3.87627 3.87627 0.533333 8 0.533333C12.1237 0.533333 15.4667 3.87627 15.4667 8C15.4667 12.1237 12.1237 15.4667 8 15.4667Z'
const LOGOUT_PATH =
  'M11.2 4.7999L14.4 7.9999L11.2 11.4666M14.4 7.9999L4.26666 7.9999M8.53333 14.3999L1.6 14.3999L1.6 1.5999L8.53333 1.5999'

interface UserMenuProps {
  onSignOut: () => void
}

export const UserMenu = ({ onSignOut }: UserMenuProps) => {
  const { token } = useAuth()
  const { getRoles, signOut } = useMdkAuth()
  const { timezone, setTimezone } = useTimezone()
  const [tzDialogOpen, setTzDialogOpen] = useState(false)

  // The menu's first row: the signed-in name, with the role under it. A token
  // with no name (OAuth) shows just the role.
  const identity = useMemo(() => {
    const roles = token === null ? [] : (getRoles?.(token) ?? [])
    const userName = token === null ? null : nameFromToken(token)
    const roleLabel = formatRoleLabel(roles[0])
    const icon = <MenuGlyph d={USER_CIRCLE_PATH} />
    if (userName === null) return { primary: roleLabel, icon }
    return { primary: userName, role: roles.length > 0 ? roleLabel : undefined, icon }
  }, [token, getRoles])

  return (
    <>
      <ProfileMenu
        // The menu shows the details on hover, and on arrow-key focus, so
        // keyboard users can read them too.
        footer={<span data-testid="app-version">{formatVersionLabel(BUILD_INFO)}</span>}
        footerDetails={
          <div className="mdk-ui-shell-build-info">
            <div>Branch: {BUILD_INFO.branch}</div>
            <div>Commit: {BUILD_INFO.commit}</div>
            <div>Built: {BUILD_INFO.builtAt}</div>
          </div>
        }
        identity={identity}
        items={[
          {
            overline: 'Timezone',
            label: timezone,
            icon: <MenuGlyph d={CLOCK_PATH} />,
            onSelect: () => setTzDialogOpen(true),
          },
          {
            label: 'Sign Out',
            icon: <MenuGlyph d={LOGOUT_PATH} />,
            onSelect: () => {
              // The provider owns how a session ends — the template never
              // touches the store directly.
              signOut()
              onSignOut()
            },
          },
        ]}
      />
      <Dialog open={tzDialogOpen} onOpenChange={setTzDialogOpen}>
        <DialogContent title="Change Timezone" closable bare>
          <div className="mdk-ui-shell-tz-dialog">
            <label className="mdk-ui-shell-tz-dialog__label" htmlFor="mdk-ui-shell-tz-select">
              Display all times in:
            </label>
            <select
              id="mdk-ui-shell-tz-select"
              className="mdk-ui-shell-tz-dialog__select"
              value={timezone}
              onChange={(event) => {
                setTimezone(event.target.value)
                setTzDialogOpen(false)
              }}
            >
              {SUPPORTED_TIMEZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
