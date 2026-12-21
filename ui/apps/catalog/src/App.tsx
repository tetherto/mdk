import { Cross1Icon, HamburgerMenuIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons'
import type { SidebarMenuItem } from '@tetherto/mdk-react-devkit/primitives'
import { Button, Sidebar } from '@tetherto/mdk-react-devkit/primitives'
import { useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import './App.scss'
import { COMPONENT_NAV, getBreadcrumbs } from './constants/navigation'
import { useDeviceResolution } from '@tetherto/mdk-react-adapter'

const sortMenuItems = (items: SidebarMenuItem[]): SidebarMenuItem[] =>
  [...items]
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((item) => (item.items ? { ...item, items: sortMenuItems(item.items) } : item))

const filterMenuItems = (items: SidebarMenuItem[], query: string): SidebarMenuItem[] =>
  items.reduce<SidebarMenuItem[]>((acc, item) => {
    if (item.items) {
      const filteredChildren = filterMenuItems(item.items, query)
      if (filteredChildren.length > 0 || item.label.toLowerCase().includes(query)) {
        acc.push({ ...item, items: filteredChildren.length > 0 ? filteredChildren : item.items })
      }
    } else if (item.label.toLowerCase().includes(query)) {
      acc.push(item)
    }
    return acc
  }, [])

const App = (): JSX.Element => {
  const navigate = useNavigate()
  const location = useLocation()
  const mainRef = useRef<HTMLDivElement>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { isMobile } = useDeviceResolution()
  // Leaving the phone layout closes the menu, so it does not reopen by itself
  // on the way back.
  const [menuLayout, setMenuLayout] = useState(isMobile)

  if (menuLayout !== isMobile) {
    setMenuLayout(isMobile)
    setSidebarOpen(false)
  }

  const activeSection = location.pathname === '/' ? '' : location.pathname.slice(1)

  const breadcrumbTrail = useMemo(() => {
    if (!activeSection) return null
    const trail = getBreadcrumbs(activeSection)
    if (!trail || trail.length < 2) return null
    return trail
  }, [activeSection])

  const sortedAndFilteredNav = useMemo(() => {
    const sorted = COMPONENT_NAV.map((section) => ({
      ...section,
      items: section.items ? sortMenuItems(section.items) : undefined,
    }))

    if (!searchQuery.trim()) {
      return sorted
    }

    const query = searchQuery.toLowerCase().trim()

    return sorted
      .map((section) => {
        if (!section.items) {
          return section.label.toLowerCase().includes(query) ? section : null
        }

        const filteredItems = filterMenuItems(section.items, query)

        if (filteredItems.length === 0 && !section.label.toLowerCase().includes(query)) {
          return null
        }

        return {
          ...section,
          items: filteredItems.length > 0 ? filteredItems : section.items,
        }
      })
      .filter(Boolean) as SidebarMenuItem[]
  }, [searchQuery])

  const handleNavClick = (item: SidebarMenuItem): void => {
    navigate(`/${item.id}`)
    mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    setSidebarOpen(false)
  }

  const searchHeader = (
    <div className="demo-app__search">
      <MagnifyingGlassIcon className="demo-app__search-icon" />
      <input
        id="sidebar-search"
        name="sidebar-search"
        type="text"
        placeholder="Search components..."
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        className="demo-app__search-input"
      />
      {searchQuery && (
        <button
          className="demo-app__search-clear"
          onClick={() => setSearchQuery('')}
          aria-label="Clear search"
        >
          ×
        </button>
      )}
    </div>
  )

  return (
    <div className="demo-app">
      <Sidebar
        items={sortedAndFilteredNav}
        activeId={activeSection}
        onItemClick={handleNavClick}
        defaultExpanded={!!searchQuery}
        header={searchHeader}
        className="demo-app__nav"
        // Always given, so the catalog's own menu never pairs with the
        // AppHeader demos on its pages.
        overlay={isMobile}
        visible={!isMobile || sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      <main
        className={`demo-app__main${isMobile && sidebarOpen ? ' demo-app__main--menu-open' : ''}`}
        ref={mainRef}
      >
        <div className="demo-app__content">
          <div className="demo-app__content-header">
            {isMobile && (
              <Button
                className="demo-app__header-menu-button"
                variant="tertiary"
                size="sm"
                icon={sidebarOpen ? <Cross1Icon /> : <HamburgerMenuIcon />}
                aria-label={sidebarOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={sidebarOpen}
                onClick={() => setSidebarOpen((open) => !open)}
              />
            )}
            {breadcrumbTrail &&
              (isMobile ? (
                <nav className="demo-app__phone-title" aria-label="Breadcrumb">
                  <span className="demo-app__phone-title-trail">
                    {breadcrumbTrail
                      .slice(0, -1)
                      .map((item) => item.label)
                      .join(' / ')}
                  </span>
                  <span className="demo-app__phone-title-page" aria-current="page">
                    {breadcrumbTrail.at(-1)?.label}
                  </span>
                </nav>
              ) : (
                <nav className="mdk-breadcrumbs demo-app__breadcrumbs" aria-label="Breadcrumb">
                  <ol className="mdk-breadcrumbs__list">
                    {breadcrumbTrail.map((item, index) => {
                      const isLast = index === breadcrumbTrail.length - 1
                      return (
                        <li key={item.id || 'home'} className="mdk-breadcrumbs__item">
                          {isLast ? (
                            <span
                              className="mdk-breadcrumbs__link mdk-breadcrumbs__link--current"
                              aria-current="page"
                            >
                              {item.label}
                            </span>
                          ) : (
                            <span className="mdk-breadcrumbs__link">{item.label}</span>
                          )}
                          {!isLast && (
                            <span className="mdk-breadcrumbs__separator" aria-hidden="true">
                              /
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ol>
                </nav>
              ))}
          </div>
          {/* The open menu covers the page, so Tab cannot reach it. */}
          <div className="demo-app__page" inert={isMobile && sidebarOpen}>
            <Outlet />
          </div>
        </div>
      </main>
    </div>
  )
}

export default App
