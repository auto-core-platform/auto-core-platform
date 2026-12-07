import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { getErrorMessage, normalizeApiError } from '@/api/api-error'
import {
  createDashboardWidget,
  dashboardWidgetStoreKeys,
  deleteDashboardWidget,
  importDashboardWidgets,
  useDashboardWidgetsQuery,
  type DashboardWidgetDto,
  type DashboardWidgetsListResponseDto,
} from '@/api/dashboard-widgets'
import { generateId } from '@/lib/id'
import { i18n } from '@/lib/i18n'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

const STORAGE_PREFIX = 'acp:dashboard-widgets:'
const MAX_WIDGETS = 30

type CreateDashboardWidgetInput = Omit<DashboardWidget, 'id' | 'createdAt'>

type DashboardWidgetsContextValue = {
  widgets: DashboardWidget[]
  addWidget: (input: CreateDashboardWidgetInput) => void
  removeWidget: (id: string) => void
  /** True while the server list of the active tenant is loading. */
  isLoading?: boolean
  /** True when the server list could not be loaded; `reload` fetches it again. */
  isError?: boolean
  reload?: () => void
}

const DashboardWidgetsContext = React.createContext<DashboardWidgetsContextValue | null>(null)

function getStorageKey(userKey: string): string {
  return `${STORAGE_PREFIX}${userKey}`
}

function buildWidget(input: CreateDashboardWidgetInput): DashboardWidget {
  return { ...input, id: generateId(), createdAt: new Date().toISOString() }
}

function isStoredWidget(entry: unknown): entry is DashboardWidget {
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
}

function loadWidgets(storageKey: string): DashboardWidget[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    return Array.isArray(parsed) ? parsed.filter(isStoredWidget).slice(0, MAX_WIDGETS) : []
  } catch {
    return []
  }
}

function removeLegacyWidgets(storageKey: string) {
  try {
    window.localStorage.removeItem(storageKey)
  } catch {
    // Storage may be blocked: the server copy is what counts.
  }
}

function toWidget(dto: DashboardWidgetDto): DashboardWidget {
  return dto
}

/** Only the fields the API accepts: it rejects unknown properties. */
function toWidgetFields({
  name,
  sourceKey,
  sourceLabel,
  href,
  displayType,
  groupByField,
  metricCalculation,
  metricField,
}: DashboardWidget): CreateDashboardWidgetInput {
  return { name, sourceKey, sourceLabel, href, displayType, groupByField, metricCalculation, metricField }
}

/** No active tenant (a platform admin outside any tenant): widgets stay on this device, as before. */
function LocalWidgetsStore({ userKey, children }: { userKey: string; children: React.ReactNode }) {
  const storageKey = React.useMemo(() => getStorageKey(userKey), [userKey])
  const [widgets, setWidgets] = React.useState<DashboardWidget[]>(() => loadWidgets(storageKey))
  const [hydratedStorageKey, setHydratedStorageKey] = React.useState(storageKey)

  React.useEffect(() => {
    setWidgets(loadWidgets(storageKey))
    setHydratedStorageKey(storageKey)
  }, [storageKey])

  // Persist only once the widgets of the current key were loaded, so a key change never overwrites the new key.
  React.useEffect(() => {
    if (hydratedStorageKey !== storageKey) return
    window.localStorage.setItem(storageKey, JSON.stringify(widgets))
  }, [storageKey, hydratedStorageKey, widgets])

  const addWidget = React.useCallback((input: CreateDashboardWidgetInput) => {
    setWidgets((previous) => [buildWidget(input), ...previous].slice(0, MAX_WIDGETS))
  }, [])

  const removeWidget = React.useCallback((id: string) => {
    setWidgets((previous) => previous.filter((widget) => widget.id !== id))
  }, [])

  const value = React.useMemo<DashboardWidgetsContextValue>(
    () => ({ widgets, addWidget, removeWidget }),
    [widgets, addWidget, removeWidget],
  )

  return <DashboardWidgetsContext.Provider value={value}>{children}</DashboardWidgetsContext.Provider>
}

/** Takes over the widgets this browser kept before they moved to the server (once, into the first tenant). */
function useLegacyWidgetImport(tenantId: string, userKey: string, enabled: boolean) {
  const queryClient = useQueryClient()
  const attemptedRef = React.useRef(false)

  React.useEffect(() => {
    if (!enabled || attemptedRef.current) return
    const storageKey = getStorageKey(userKey)
    const legacy = loadWidgets(storageKey)
    if (legacy.length === 0) return
    attemptedRef.current = true

    const finish = () => {
      removeLegacyWidgets(storageKey)
      void queryClient.invalidateQueries({ queryKey: dashboardWidgetStoreKeys.list(tenantId, userKey) })
    }

    void importDashboardWidgets(legacy.map((widget) => ({ ...toWidgetFields(widget), createdAt: widget.createdAt })))
      .then((result) => {
        finish()
        if (result.imported > 0) {
          toast.success(i18n.t('common:dashboard.widgetsImported', { count: result.imported }))
        }
      })
      .catch((error) => {
        // Already imported for this tenant: nothing left to take over.
        if (normalizeApiError(error)?.code === 'DASHBOARD_WIDGETS_ALREADY_IMPORTED') finish()
      })
  }, [enabled, queryClient, tenantId, userKey])
}

function ServerWidgetsStore({
  userKey,
  tenantId,
  children,
}: {
  userKey: string
  tenantId: string
  children: React.ReactNode
}) {
  const queryClient = useQueryClient()
  const query = useDashboardWidgetsQuery(tenantId, userKey)
  const queryKey = dashboardWidgetStoreKeys.list(tenantId, userKey)
  useLegacyWidgetImport(tenantId, userKey, query.isSuccess)

  const widgets = React.useMemo(() => (query.data?.data ?? []).map(toWidget), [query.data])

  const patchList = React.useCallback(
    (update: (list: DashboardWidgetDto[]) => DashboardWidgetDto[]) => {
      queryClient.setQueryData<DashboardWidgetsListResponseDto>(queryKey, (current) => ({
        data: update(current?.data ?? []),
      }))
    },
    [queryClient, queryKey],
  )

  const addWidget = React.useCallback(
    (input: CreateDashboardWidgetInput) => {
      const next = buildWidget(input)
      patchList((list) => [next, ...list].slice(0, MAX_WIDGETS))
      void createDashboardWidget({ id: next.id, ...toWidgetFields(next) })
        .catch((error) => {
          patchList((list) => list.filter((widget) => widget.id !== next.id))
          toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetSaveFailed')))
        })
        .finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [patchList, queryClient, queryKey],
  )

  const removeWidget = React.useCallback(
    (id: string) => {
      patchList((list) => list.filter((widget) => widget.id !== id))
      void deleteDashboardWidget(id)
        .catch((error) => {
          // 404: already gone (removed on another device), which is what was asked for.
          if (normalizeApiError(error)?.status === 404) return
          toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetRemoveFailed')))
        })
        .finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [patchList, queryClient, queryKey],
  )

  const reload = React.useCallback(() => {
    void query.refetch()
  }, [query])

  const value = React.useMemo<DashboardWidgetsContextValue>(
    () => ({ widgets, addWidget, removeWidget, isLoading: query.isPending, isError: query.isError, reload }),
    [widgets, addWidget, removeWidget, query.isPending, query.isError, reload],
  )

  return <DashboardWidgetsContext.Provider value={value}>{children}</DashboardWidgetsContext.Provider>
}

type DashboardWidgetsProviderProps = {
  userKey: string
  /** Null for a session without an active tenant. */
  tenantId?: string | null
  children: React.ReactNode
}

export function DashboardWidgetsProvider({ userKey, tenantId, children }: DashboardWidgetsProviderProps) {
  if (!tenantId) return <LocalWidgetsStore userKey={userKey}>{children}</LocalWidgetsStore>
  return (
    <ServerWidgetsStore key={`${tenantId}:${userKey}`} userKey={userKey} tenantId={tenantId}>
      {children}
    </ServerWidgetsStore>
  )
}

export function useDashboardWidgets() {
  const context = React.useContext(DashboardWidgetsContext)
  if (!context) {
    throw new Error('useDashboardWidgets must be used within a DashboardWidgetsProvider.')
  }
  return context
}
