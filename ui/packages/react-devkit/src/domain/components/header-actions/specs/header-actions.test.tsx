import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { AlarmsBellButton } from '../alarms-bell-button'
import { ProfileMenu } from '../profile-menu'

describe('AlarmsBellButton', () => {
  it('renders without a badge when no counts are provided', () => {
    const { container } = render(<AlarmsBellButton />)
    expect(container.querySelector('.mdk-alarms-bell-button__badge')).toBeNull()
  })

  it('renders the four severity cells in grid order when counts are provided', () => {
    const { container } = render(
      <AlarmsBellButton counts={{ critical: 2, high: 5, medium: 11, warning: 1234 }} />,
    )
    const cells = Array.from(container.querySelectorAll('.mdk-alarms-bell-button__badge-row'))
    expect(cells.map((cell) => cell.textContent)).toEqual(['2', '5', '11', '1,234'])
    expect(cells.map((cell) => cell.className.match(/badge-row--(\w+)/)?.[1])).toEqual([
      'critical',
      'high',
      'medium',
      'warning',
    ])
  })

  it('names the severity in a tooltip on a cell', async () => {
    const { container } = render(<AlarmsBellButton counts={{ critical: 2, high: 5 }} />)
    const high = container.querySelector('.mdk-alarms-bell-button__badge-row--high')!
    fireEvent.focus(high)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('high')
  })

  // A blank cell reads as "no data"; a missing severity is an explicit 0.
  it('shows a severity missing from the counts as 0', () => {
    const { container } = render(<AlarmsBellButton counts={{ high: 3 }} />)
    const cells = Array.from(container.querySelectorAll('.mdk-alarms-bell-button__badge-row'))
    expect(cells.map((cell) => cell.textContent)).toEqual(['0', '3', '0', '0'])
  })

  it('shows a dash in every cell while loading', () => {
    const { container } = render(<AlarmsBellButton counts={{ critical: 4 }} loading />)
    const cells = Array.from(container.querySelectorAll('.mdk-alarms-bell-button__badge-row'))
    expect(cells.map((cell) => cell.textContent)).toEqual(['-', '-', '-', '-'])
  })

  it('blinks the critical count only while it is above 0', () => {
    const blinking = (counts: Record<string, number>, loading = false): number =>
      render(<AlarmsBellButton counts={counts} loading={loading} />).container.querySelectorAll(
        '.mdk-alarms-bell-button__badge-row--blink',
      ).length
    expect(blinking({ critical: 2, high: 5 })).toBe(1)
    expect(blinking({ critical: 0, high: 5 })).toBe(0)
    expect(blinking({ critical: 2 }, true)).toBe(0)
  })

  it('invokes onClick when the bell is clicked', () => {
    const onClick = vi.fn()
    render(<AlarmsBellButton counts={{ critical: 1 }} onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: 'Active alarms' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('applies a custom aria-label', () => {
    render(<AlarmsBellButton label="Open alerts" />)
    expect(screen.getByRole('button', { name: 'Open alerts' })).toBeInTheDocument()
  })

  it('renders counts as plain text (single button) when onSeverityClick is omitted', () => {
    render(<AlarmsBellButton counts={{ critical: 2, high: 5, medium: 11, warning: 1 }} />)
    // Only the bell itself is a button.
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('makes each severity count its own button when onSeverityClick is provided', () => {
    const onSeverityClick = vi.fn()
    render(
      <AlarmsBellButton
        counts={{ critical: 2, high: 5, medium: 11, warning: 1 }}
        onSeverityClick={onSeverityClick}
      />,
    )
    // Bell + four severity buttons.
    expect(screen.getAllByRole('button')).toHaveLength(5)
    fireEvent.click(screen.getByRole('button', { name: 'critical alarms' }))
    expect(onSeverityClick).toHaveBeenCalledWith('critical', expect.anything())
  })

  it('does not fire the bell onClick when a severity is clicked', () => {
    const onClick = vi.fn()
    const onSeverityClick = vi.fn()
    render(
      <AlarmsBellButton counts={{ high: 3 }} onClick={onClick} onSeverityClick={onSeverityClick} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'high alarms' }))
    expect(onSeverityClick).toHaveBeenCalledTimes(1)
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('ProfileMenu', () => {
  it('renders the trigger button with the default accessible label', () => {
    render(<ProfileMenu items={[{ label: 'Sign out', onSelect: () => {} }]} />)
    expect(screen.getByRole('button', { name: 'Profile menu' })).toBeInTheDocument()
  })

  it('accepts a custom icon for the trigger', () => {
    render(
      <ProfileMenu
        items={[{ label: 'Sign out', onSelect: () => {} }]}
        icon={<span data-testid="custom-avatar" />}
      />,
    )
    expect(screen.getByTestId('custom-avatar')).toBeInTheDocument()
  })

  it('applies a custom className and aria-label on the trigger', () => {
    render(
      <ProfileMenu
        items={[{ label: 'Sign out', onSelect: () => {} }]}
        className="extra-class"
        label="Account menu"
      />,
    )
    const button = screen.getByRole('button', { name: 'Account menu' })
    expect(button.className).toMatch(/extra-class/)
  })

  it('renders the footer under the items, outside the selectable items', async () => {
    render(
      <ProfileMenu
        items={[{ label: 'Sign out', onSelect: () => {} }]}
        footer={<span data-testid="app-version">v1.0.0 · abc1234</span>}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Profile menu' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    fireEvent.click(trigger)

    const footer = await screen.findByTestId('app-version')
    expect(footer).toHaveTextContent('v1.0.0 · abc1234')
    expect(footer.closest('[role="menuitem"]')).toBeNull()
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })

  it('lets the keyboard reach the footer details and keeps the menu open on Enter', async () => {
    const onSelect = vi.fn()
    render(
      <ProfileMenu
        items={[{ label: 'Sign out', onSelect }]}
        footer={<span data-testid="app-version">v1.0.0 · abc1234</span>}
        footerDetails={<span>Commit: abc1234def</span>}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Profile menu' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    fireEvent.click(trigger)

    // The footer is in the menu's arrow-key order, after the items.
    const items = await screen.findAllByRole('menuitem')
    expect(items).toHaveLength(2)
    const footerItem = items[1]!
    expect(footerItem).toContainElement(screen.getByTestId('app-version'))

    // Focus (where the arrow keys land) opens the details.
    fireEvent.focus(footerItem)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Commit: abc1234def')

    // Choosing it neither runs an item nor closes the menu.
    fireEvent.keyDown(footerItem, { key: 'Enter' })
    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByTestId('app-version')).toBeInTheDocument()
  })

  it('renders the identity row with only the lines it is given, outside the menu items', async () => {
    render(
      <ProfileMenu
        identity={{ primary: 'alice@example.com', role: 'Admin' }}
        items={[{ label: 'Sign out', onSelect: () => {} }]}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Profile menu' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    fireEvent.click(trigger)

    const menu = await screen.findByRole('menu')
    expect(menu).toHaveClass('mdk-profile-menu__content')
    expect(screen.getByText('alice@example.com')).toHaveClass('mdk-profile-menu__identity-primary')
    expect(screen.getByText('Admin')).toHaveClass('mdk-profile-menu__identity-role')
    expect(menu.querySelector('.mdk-profile-menu__identity-name')).toBeNull()
    // Information only: the one menu item is the caller's.
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })

  it('renders an overline above an item label, and a custom identity icon', async () => {
    render(
      <ProfileMenu
        identity={{ primary: 'alice@example.com', icon: <span data-testid="identity-icon" /> }}
        items={[{ overline: 'Timezone', label: 'Europe/Paris', onSelect: () => {} }]}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Profile menu' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    fireEvent.click(trigger)

    const item = await screen.findByRole('menuitem')
    expect(item).toHaveClass('mdk-profile-menu__item--with-overline')
    const overline = screen.getByText('Timezone')
    expect(overline).toHaveClass('mdk-profile-menu__item-overline')
    // The overline comes first, then the value it names.
    expect(overline.nextElementSibling).toHaveTextContent('Europe/Paris')
    expect(screen.getByTestId('identity-icon')).toBeInTheDocument()
  })

  it('prefers identity over user, and skips the row for an empty identity', async () => {
    const { unmount } = render(
      <ProfileMenu
        user="legacy label"
        identity={{ primary: 'alice@example.com' }}
        items={[{ label: 'Sign out', onSelect: () => {} }]}
      />,
    )
    let trigger = screen.getByRole('button', { name: 'Profile menu' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    fireEvent.click(trigger)
    expect(await screen.findByText('alice@example.com')).toBeInTheDocument()
    expect(screen.queryByText('legacy label')).toBeNull()
    unmount()

    render(
      <ProfileMenu
        user="legacy label"
        identity={{}}
        items={[{ label: 'Sign out', onSelect: () => {} }]}
      />,
    )
    trigger = screen.getByRole('button', { name: 'Profile menu' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    fireEvent.click(trigger)
    expect(await screen.findByText('legacy label')).toBeInTheDocument()
  })

  it('accepts items that exercise the danger / description / icon branches without throwing on mount', () => {
    expect(() =>
      render(
        <ProfileMenu
          user="alice@example.com"
          items={[
            {
              label: 'Account',
              onSelect: () => {},
              icon: <span data-testid="item-icon" />,
              description: 'Manage profile',
            },
            { label: 'Sign out', onSelect: () => {}, danger: true, disabled: true },
          ]}
        />,
      ),
    ).not.toThrow()
  })
})
