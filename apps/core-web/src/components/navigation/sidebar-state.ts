import { useCallback, useState } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * The key and value of the first sidebar release stay as they are, so a saved preference still
 * applies after the redesign. The stored value is `'true'` when the sidebar shows icons only.
 */
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'acp:sidebar-collapsed'
const SIDEBAR_GROUPS_STORAGE_KEY = 'acp:sidebar-groups'

type SidebarGroupState = Record<string, boolean>

/** Below this width (phones and tablets) the sidebar starts as an icon rail so the content keeps the full width. */
export const SIDEBAR_AUTO_COLLAPSE_BELOW_PX = 1024

/** The stored choice, or `null` when this device has not chosen yet. */
function readStoredCollapsed(): boolean | null {
  try {
    const stored = window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)
    return stored === null ? null : stored === 'true'
  } catch {
    return null
  }
}

function writeStoredCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(collapsed))
  } catch {
    // Storage can be blocked (private window, cleared site data). The sidebar still works for this visit.
  }
}

function readStoredGroupState(): SidebarGroupState {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SIDEBAR_GROUPS_STORAGE_KEY) ?? 'null')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    return Object.fromEntries(Object.entries(parsed).filter(([, open]) => typeof open === 'boolean'))
  } catch {
    return {}
  }
}

function writeStoredGroupState(state: SidebarGroupState) {
  try {
    window.localStorage.setItem(SIDEBAR_GROUPS_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Same as writeStoredCollapsed: the groups keep their state until the page is reloaded.
  }
}

/** The workshop board and planner need the width for columns, so they collapse the sidebar earlier. */
export const WORKSHOP_SIDEBAR_AUTO_COLLAPSE_BELOW_PX = 1280

const WORKSHOP_WIDE_PATHS = ['/workshop/board', '/workshop/planner']

function isWorkshopWidePath(pathname: string) {
  return WORKSHOP_WIDE_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
}

/** A landscape tablet (1024 px, touch) sits exactly on the desktop threshold, so touch devices collapse up to and including it. */
const TOUCH_SIDEBAR_AUTO_COLLAPSE_UP_TO_PX = 1024

function isCoarsePointer() {
  try {
    return window.matchMedia('(pointer: coarse)').matches
  } catch {
    return false
  }
}

function autoOpen(pathname: string) {
  const threshold = isWorkshopWidePath(pathname)
    ? WORKSHOP_SIDEBAR_AUTO_COLLAPSE_BELOW_PX
    : SIDEBAR_AUTO_COLLAPSE_BELOW_PX
  if (window.innerWidth < threshold) {
    return false
  }
  return !(window.innerWidth <= TOUCH_SIDEBAR_AUTO_COLLAPSE_UP_TO_PX && isCoarsePointer())
}

/**
 * Whether the sidebar is expanded. Without a stored choice it starts expanded on wide screens and
 * collapsed below 1024 px, up to 1024 px on touch devices (below 1280 px on the workshop board and planner). An explicit choice is
 * kept per browser and wins on every width and page.
 */
export function useSidebarOpen(pathname = '') {
  const [choice, setChoice] = useState<boolean | null>(() => {
    const collapsed = readStoredCollapsed()
    return collapsed === null ? null : !collapsed
  })

  const setOpen = useCallback((nextOpen: boolean) => {
    setChoice(nextOpen)
    writeStoredCollapsed(!nextOpen)
  }, [])

  return [choice ?? autoOpen(pathname), setOpen] as const
}

/** The sidebar state for the current route. */
export function useRouteSidebarOpen() {
  return useSidebarOpen(useLocation().pathname)
}

/** Open state of one navigation group. Groups start open, and the choice is kept per browser. */
export function useSidebarGroupOpen(groupId: string) {
  const [open, setOpenState] = useState(() => readStoredGroupState()[groupId] ?? true)

  const setOpen = useCallback(
    (nextOpen: boolean) => {
      setOpenState(nextOpen)
      writeStoredGroupState({ ...readStoredGroupState(), [groupId]: nextOpen })
    },
    [groupId],
  )

  return [open, setOpen] as const
}
