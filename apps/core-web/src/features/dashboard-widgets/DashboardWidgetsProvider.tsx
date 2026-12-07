import * as React from 'react'
import { generateId } from '@/lib/id'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

const STORAGE_PREFIX = 'acp:dashboard-widgets:'
const MAX_WIDGETS = 30

type CreateDashboardWidgetInput = Omit<DashboardWidget, 'id' | 'createdAt'>

type DashboardWidgetsContextValue = {
  widgets: DashboardWidget[]
  addWidget: (input: CreateDashboardWidgetInput) => void
  removeWidget: (id: string) => void
  /** True until the user has had any widget list: only then role defaults are put in. */
  neverConfigured: boolean
  /** Puts role defaults in once; does nothing when the user already configured the dashboard. */
  seedWidgets: (inputs: CreateDashboardWidgetInput[]) => void
}

const DashboardWidgetsContext = React.createContext<DashboardWidgetsContextValue | null>(null)

function getStorageKey(userKey: string): string {
  return `${STORAGE_PREFIX}${userKey}`
}

function createWidgetId(): string {
  return generateId()
}

function hasStoredWidgets(storageKey: string): boolean {
  try {
    return window.localStorage.getItem(storageKey) !== null
  } catch {
    return true
  }
}

function loadWidgets(storageKey: string): DashboardWidget[] {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []

    return parsed
      .filter((entry): entry is DashboardWidget => {
        if (!entry || typeof entry !== 'object') return false
        const widget = entry as Partial<DashboardWidget>
        return (
          typeof widget.id === 'string' &&
          typeof widget.name === 'string' &&
          typeof widget.sourceKey === 'string' &&
          typeof widget.sourceLabel === 'string' &&
          typeof widget.href === 'string' &&
          typeof widget.displayType === 'string' &&
          typeof widget.createdAt === 'string'
        )
      })
      .slice(0, MAX_WIDGETS)
  } catch {
    return []
  }
}

type DashboardWidgetsProviderProps = {
  userKey: string
  children: React.ReactNode
}

export function DashboardWidgetsProvider({ userKey, children }: DashboardWidgetsProviderProps) {
  const storageKey = React.useMemo(() => getStorageKey(userKey), [userKey])
  const [widgets, setWidgets] = React.useState<DashboardWidget[]>(() => loadWidgets(storageKey))
  const [hydratedStorageKey, setHydratedStorageKey] = React.useState(storageKey)
  const [neverConfigured, setNeverConfigured] = React.useState(() => !hasStoredWidgets(storageKey))

  React.useEffect(() => {
    setWidgets(loadWidgets(storageKey))
    setNeverConfigured(!hasStoredWidgets(storageKey))
    setHydratedStorageKey(storageKey)
  }, [storageKey])

  // hydratedStorageKey is set after loading widgets (in the first React.useEffect via setHydratedStorageKey)
  // to prevent writing to localStorage during initial hydration/when storageKey changes.
  // The effect should only persist widgets when hydratedStorageKey === storageKey.
  React.useEffect(() => {
    if (hydratedStorageKey !== storageKey) return
    // A never-configured dashboard writes nothing yet, so role defaults can still be put in (and removing all later sticks).
    if (neverConfigured) return
    window.localStorage.setItem(storageKey, JSON.stringify(widgets))
  }, [storageKey, hydratedStorageKey, widgets, neverConfigured])

  const addWidget = React.useCallback((input: CreateDashboardWidgetInput) => {
    setNeverConfigured(false)
    setWidgets((previous) => {
      const next: DashboardWidget = {
        ...input,
        id: createWidgetId(),
        createdAt: new Date().toISOString(),
      }
      return [next, ...previous].slice(0, MAX_WIDGETS)
    })
  }, [])

  const seedWidgets = React.useCallback((inputs: CreateDashboardWidgetInput[]) => {
    setNeverConfigured(false)
    setWidgets((previous) => {
      if (previous.length > 0) return previous
      const createdAt = new Date().toISOString()
      return inputs.map((input) => ({ ...input, id: createWidgetId(), createdAt })).slice(0, MAX_WIDGETS)
    })
  }, [])

  const removeWidget = React.useCallback((id: string) => {
    setNeverConfigured(false)
    setWidgets((previous) => previous.filter((widget) => widget.id !== id))
  }, [])

  const value = React.useMemo<DashboardWidgetsContextValue>(
    () => ({
      widgets,
      addWidget,
      removeWidget,
      neverConfigured,
      seedWidgets,
    }),
    [widgets, addWidget, removeWidget, neverConfigured, seedWidgets],
  )

  return <DashboardWidgetsContext.Provider value={value}>{children}</DashboardWidgetsContext.Provider>
}

export function useDashboardWidgets() {
  const context = React.useContext(DashboardWidgetsContext)
  if (!context) {
    throw new Error('useDashboardWidgets must be used within a DashboardWidgetsProvider.')
  }
  return context
}
