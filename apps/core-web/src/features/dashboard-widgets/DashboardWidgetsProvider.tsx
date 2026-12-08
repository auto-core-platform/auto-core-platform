import * as React from 'react'
import { generateId } from '@/lib/id'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

const STORAGE_PREFIX = 'acp:dashboard-widgets:'
const MAX_WIDGETS = 30

type CreateDashboardWidgetInput = Omit<DashboardWidget, 'id' | 'createdAt'>
type DashboardWidgetChanges = Pick<
  DashboardWidget,
  'name' | 'displayType' | 'groupByField' | 'metricCalculation' | 'metricField'
>

type DashboardWidgetsContextValue = {
  widgets: DashboardWidget[]
  addWidget: (input: CreateDashboardWidgetInput) => void
  removeWidget: (id: string) => void
  updateWidget: (id: string, changes: DashboardWidgetChanges) => void
  /** Swaps a widget with another one (the visible neighbour when moving up/down). */
  swapWidgets: (idA: string, idB: string) => void
  restoreWidget: (widget: DashboardWidget, index: number) => void
  /** Where the widgets are stored; nothing is stored for a never-configured dashboard (role defaults go in then). */
  storageKey: string
}

const DashboardWidgetsContext = React.createContext<DashboardWidgetsContextValue | null>(null)

function getStorageKey(userKey: string): string {
  return `${STORAGE_PREFIX}${userKey}`
}

function createWidgetId(): string {
  return generateId()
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

  React.useEffect(() => {
    setWidgets(loadWidgets(storageKey))
    setHydratedStorageKey(storageKey)
  }, [storageKey])

  // hydratedStorageKey is set after loading widgets (in the first React.useEffect via setHydratedStorageKey)
  // to prevent writing to localStorage during initial hydration/when storageKey changes.
  // The effect should only persist widgets when hydratedStorageKey === storageKey.
  React.useEffect(() => {
    if (hydratedStorageKey !== storageKey) return
    window.localStorage.setItem(storageKey, JSON.stringify(widgets))
  }, [storageKey, hydratedStorageKey, widgets])

  const addWidget = React.useCallback((input: CreateDashboardWidgetInput) => {
    setWidgets((previous) => {
      const next: DashboardWidget = {
        ...input,
        id: createWidgetId(),
        createdAt: new Date().toISOString(),
      }
      return [...previous, next].slice(-MAX_WIDGETS)
    })
  }, [])

  const removeWidget = React.useCallback((id: string) => {
    setWidgets((previous) => previous.filter((widget) => widget.id !== id))
  }, [])

  const updateWidget = React.useCallback((id: string, changes: DashboardWidgetChanges) => {
    setWidgets((previous) => previous.map((widget) => (widget.id === id ? { ...widget, ...changes } : widget)))
  }, [])

  const swapWidgets = React.useCallback((idA: string, idB: string) => {
    setWidgets((previous) => {
      const a = previous.findIndex((widget) => widget.id === idA)
      const b = previous.findIndex((widget) => widget.id === idB)
      if (a < 0 || b < 0 || a === b) return previous
      const next = [...previous]
      ;[next[a], next[b]] = [next[b], next[a]]
      return next
    })
  }, [])

  const restoreWidget = React.useCallback((widget: DashboardWidget, index: number) => {
    setWidgets((previous) => {
      if (previous.some((entry) => entry.id === widget.id) || previous.length >= MAX_WIDGETS) return previous
      const next = [...previous]
      next.splice(Math.min(Math.max(index, 0), next.length), 0, widget)
      return next
    })
  }, [])

  const value = React.useMemo<DashboardWidgetsContextValue>(
    () => ({
      widgets,
      addWidget,
      removeWidget,
      updateWidget,
      swapWidgets,
      restoreWidget,
      storageKey,
    }),
    [widgets, addWidget, removeWidget, updateWidget, swapWidgets, restoreWidget, storageKey],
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
