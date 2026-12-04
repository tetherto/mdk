import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { AlarmsBellButton } from '../alarms-bell-button'
import { ProfileMenu } from '../profile-menu'

describe('AlarmsBellButton', () => {
  it('renders without a badge when no counts are provided', () => {
    const { container } = render(<AlarmsBellButton />)
    expect(container.querySelector('.mdk-alarms-bell-button__badge')).toBeNull()
  })

  it('renders all three severity rows when counts are provided', () => {
    render(<AlarmsBellButton counts={{ critical: 2, high: 5, medium: 11 }} />)
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByText('5')).toBeInTheDocument()
    expect(screen.getByText('11')).toBeInTheDocument()
  })

  it('renders only the severities that are defined', () => {
    const { container } = render(<AlarmsBellButton counts={{ high: 3 }} />)
    expect(container.querySelector('.mdk-alarms-bell-button__badge-row--critical')).toBeNull()
    expect(container.querySelector('.mdk-alarms-bell-button__badge-row--high')).toBeInTheDocument()
    expect(container.querySelector('.mdk-alarms-bell-button__badge-row--medium')).toBeNull()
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
    render(<AlarmsBellButton counts={{ critical: 2, high: 5, medium: 11 }} />)
    // Only the bell itself is a button.
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('makes each severity count its own button when onSeverityClick is provided', () => {
    const onSeverityClick = vi.fn()
    render(
      <AlarmsBellButton counts={{ critical: 2, high: 5, medium: 11 }} onSeverityClick={onSeverityClick} />,
    )
    // Bell + three severity buttons.
    expect(screen.getAllByRole('button')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: 'critical alarms' }))
    expect(onSeverityClick).toHaveBeenCalledWith('critical', expect.anything())
  })

  it('does not fire the bell onClick when a severity is clicked', () => {
    const onClick = vi.fn()
    const onSeverityClick = vi.fn()
    render(
      <AlarmsBellButton
        counts={{ high: 3 }}
        onClick={onClick}
        onSeverityClick={onSeverityClick}
      />,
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
