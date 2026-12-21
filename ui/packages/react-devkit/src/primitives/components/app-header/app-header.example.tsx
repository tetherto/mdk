import { AppHeader, Sidebar, usePhoneMenu } from '@tetherto/mdk-react-devkit'

/**
 * Three-slot top-bar shell. `start` for a brand/toggle, `children` for the
 * main strip, `actions` for the right-edge cluster.
 */
export const AppHeaderExample = (): React.ReactNode => (
  <AppHeader start={<strong>MDK</strong>} actions={<button type="button">Sign out</button>}>
    <div className="mdk-example-header-content">Header content</div>
  </AppHeader>
)

/**
 * The phone menu, driven by the app. With `AppHeader` and `Sidebar` both on
 * the page this happens on its own; pass `usePhoneMenu()` to both when the app
 * needs the menu's state, here to close it after navigating.
 */
export const AppHeaderPhoneMenuExample = (): React.ReactNode => {
  const menu = usePhoneMenu()

  return (
    <>
      <AppHeader logo={<strong>MDK</strong>} menu={menu} />
      <Sidebar
        items={[
          { id: '/miners', label: 'Miners' },
          { id: '/pools', label: 'Pools' },
        ]}
        overlay={menu.isPhone}
        visible={!menu.isPhone || menu.open}
        onClose={menu.close}
        onItemClick={() => menu.close()}
      />
    </>
  )
}
