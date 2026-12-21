import { useCallback, useState } from 'react'
import { isPhoneViewport } from '../app-header/use-phone-menu'

const SIDEBAR_STORAGE_KEY = 'mdk-sidebar-state'
const SECTION_STORAGE_KEY = 'mdk-sidebar-sections'

type SidebarState = {
  expanded: boolean
}

type SectionStates = Record<string, boolean>

/**
 * Custom hook to persist sidebar expanded state in localStorage
 *
 * `defaultExpanded` applies where the viewport has room for it: expanded, the
 * sidebar is 220px, which is two thirds of a 393px phone, and it pushes rather
 * than overlays — so on a phone the first load starts collapsed whatever the
 * default says, and the page is readable without touching anything. A choice
 * the operator has made is held in `localStorage` and still wins, on every
 * viewport. A shell that wants the full menu on a phone opens it as a drawer
 * (`overlay`) rather than widening the rail.
 *
 * @category navigation
 * @domain generic
 * @tier agent-ready
 */
export const useSidebarExpandedState = (
  defaultExpanded: boolean,
): [boolean, (expanded: boolean) => void] => {
  const [expanded, setExpandedState] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(SIDEBAR_STORAGE_KEY)
      if (stored) {
        const state: SidebarState = JSON.parse(stored)
        return state.expanded
      }
    } catch (error) {
      // oxlint-disable-next-line no-console -- storage failure is non-fatal; surface it without throwing
      console.warn('Failed to load sidebar state from localStorage:', error)
    }
    return defaultExpanded && !isPhoneViewport()
  })

  const setExpanded = useCallback((newExpanded: boolean) => {
    setExpandedState(newExpanded)
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify({ expanded: newExpanded }))
    } catch (error) {
      // oxlint-disable-next-line no-console -- storage failure is non-fatal; surface it without throwing
      console.warn('Failed to save sidebar state to localStorage:', error)
    }
  }, [])

  return [expanded, setExpanded]
}

/**
 * Custom hook to persist individual section open/closed states in localStorage
 * @category navigation
 * @domain generic
 * @tier agent-ready
 */
export const useSidebarSectionState = (
  sectionId: string,
  defaultOpen: boolean,
): [boolean, (open: boolean) => void] => {
  const [isOpen, setIsOpenState] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(SECTION_STORAGE_KEY)
      if (stored) {
        const states: SectionStates = JSON.parse(stored)
        return states[sectionId] ?? defaultOpen
      }
    } catch (error) {
      // oxlint-disable-next-line no-console -- storage failure is non-fatal; surface it without throwing
      console.warn('Failed to load section states from localStorage:', error)
    }
    return defaultOpen
  })

  const setIsOpen = useCallback(
    (newOpen: boolean) => {
      setIsOpenState(newOpen)
      try {
        const stored = localStorage.getItem(SECTION_STORAGE_KEY)
        const states: SectionStates = stored ? JSON.parse(stored) : {}
        states[sectionId] = newOpen
        localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(states))
      } catch (error) {
        // oxlint-disable-next-line no-console -- storage failure is non-fatal; surface it without throwing
        console.warn('Failed to save section state to localStorage:', error)
      }
    },
    [sectionId],
  )

  return [isOpen, setIsOpen]
}

/**
 * Clear all sidebar state from localStorage
 */
export const clearSidebarState = (): void => {
  try {
    localStorage.removeItem(SIDEBAR_STORAGE_KEY)
    localStorage.removeItem(SECTION_STORAGE_KEY)
  } catch (error) {
    // oxlint-disable-next-line no-console -- storage failure is non-fatal; surface it without throwing
    console.warn('Failed to clear sidebar state from localStorage:', error)
  }
}
