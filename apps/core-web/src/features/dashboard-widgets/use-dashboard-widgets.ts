import * as React from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { fetchJsonWithAuth, getErrorMessage, normalizeApiError } from '@/api/api-error'
import {
  dashboardWidgetStoreKeys,
  type DashboardWidgetDto,
  type DashboardWidgetsListResponseDto,
} from '@/api/dashboard-widgets'
import type { components } from '@/api/generated/openapi'
import { generateId } from '@/lib/id'
import { i18n } from '@/lib/i18n'
import { DashboardWidgetsScopeContext } from '@/features/dashboard-widgets/dashboard-widgets-scope'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

const STORAGE_PREFIX = 'acp:dashboard-widgets:'
const MAX_WIDGETS = 30
const JSON_HEADERS = { 'Content-Type': 'application/json' }

type CreateDashboardWidgetInput = Omit<DashboardWidget, 'id' | 'createdAt'>
type ImportResult = components['schemas']['ImportDashboardWidgetsResponseDto']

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

const getStorageKey = (userKey: string) => `${STORAGE_PREFIX}${userKey}`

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

function writeLocalWidgets(storageKey: string, widgets: DashboardWidget[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(widgets))
  } catch {
    // Storage may be blocked: the list stays in memory for this session.
  }
}

/** Only the fields the API accepts: it rejects unknown properties. */
function widgetFields({
  name,
  sourceKey,
  sourceLabel,
  href,
  displayType,
  groupByField,
  metricCalculation,
  metricField,
}: DashboardWidget) {
  return { name, sourceKey, sourceLabel, href, displayType, groupByField, metricCalculation, metricField }
}

/** Per query client, so a new session never inherits the attempts of the previous one. */
const importAttempts = new WeakMap<QueryClient, Set<string>>()

/** Takes over the widgets this browser kept before they moved to the server (once, into the first tenant). */
async function importLegacyWidgets(legacy: DashboardWidget[]): Promise<boolean> {
  try {
    const result = await fetchJsonWithAuth<ImportResult>('/api/dashboard-widgets/import', 'Failed to import dashboard widgets', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ widgets: legacy.map((widget) => ({ ...widgetFields(widget), createdAt: widget.createdAt })) }),
    })
    if (result.imported > 0) toast.success(i18n.t('common:dashboard.widgetsImported', { count: result.imported }))
    return true
  } catch (error) {
    // Already imported for this tenant: nothing left to take over.
    return normalizeApiError(error)?.code === 'DASHBOARD_WIDGETS_ALREADY_IMPORTED'
  }
}

/**
 * The widgets of the signed-in user: on the server per tenant, so they follow the user across devices (AUT-1256).
 * Without an active tenant they stay in this browser. The list lives in the query cache, shared by every page.
 * `load: false` is for a consumer that only adds widgets (the list toolbar): it never requests the list.
 */
export function useDashboardWidgets({ load = true }: { load?: boolean } = {}): DashboardWidgetsContextValue {
  const scope = React.useContext(DashboardWidgetsScopeContext)
  if (!scope) {
    throw new Error('useDashboardWidgets must be used within a DashboardWidgetsProvider.')
  }
  const { userKey, tenantId } = scope
  const queryClient = useQueryClient()
  const storageKey = getStorageKey(userKey)
  const queryKey = React.useMemo(() => dashboardWidgetStoreKeys.list(tenantId ?? 'local', userKey), [tenantId, userKey])
  const query = useQuery<DashboardWidgetsListResponseDto>({
    queryKey,
    enabled: Boolean(tenantId) && load,
    queryFn: () =>
      fetchJsonWithAuth<DashboardWidgetsListResponseDto>('/api/dashboard-widgets', 'Failed to load dashboard widgets'),
    // Without a tenant the list is this browser's own: read once, then kept in sync by the writes below.
    initialData: tenantId ? undefined : { data: loadWidgets(storageKey) },
  })

  const patchList = React.useCallback(
    (update: (list: DashboardWidgetDto[]) => DashboardWidgetDto[]) => {
      const cached = queryClient.getQueryData<DashboardWidgetsListResponseDto>(queryKey)?.data
      const next = update(cached ?? (tenantId ? [] : loadWidgets(storageKey)))
      queryClient.setQueryData<DashboardWidgetsListResponseDto>(queryKey, { data: next })
      if (!tenantId) writeLocalWidgets(storageKey, next)
    },
    [queryClient, queryKey, tenantId, storageKey],
  )

  const addWidget = React.useCallback(
    (input: CreateDashboardWidgetInput) => {
      const widget: DashboardWidget = { ...input, id: generateId(), createdAt: new Date().toISOString() }
      patchList((list) => [widget, ...list].slice(0, MAX_WIDGETS))
      if (!tenantId) return
      void fetchJsonWithAuth<DashboardWidgetDto>('/api/dashboard-widgets', 'Failed to create dashboard widget', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ id: widget.id, ...widgetFields(widget) }),
      })
        .catch((error) => {
          patchList((list) => list.filter((entry) => entry.id !== widget.id))
          toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetSaveFailed')))
        })
        .finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [patchList, queryClient, queryKey, tenantId],
  )

  const removeWidget = React.useCallback(
    (id: string) => {
      patchList((list) => list.filter((widget) => widget.id !== id))
      if (!tenantId) return
      void fetchJsonWithAuth<void>(`/api/dashboard-widgets/${encodeURIComponent(id)}`, 'Failed to delete dashboard widget', {
        method: 'DELETE',
      })
        .catch((error) => {
          // 404: already gone (removed on another device), which is what was asked for.
          if (normalizeApiError(error)?.status !== 404) {
            toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetRemoveFailed')))
          }
        })
        .finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [patchList, queryClient, queryKey, tenantId],
  )

  const loaded = load && query.isSuccess && Boolean(tenantId)
  React.useEffect(() => {
    if (!loaded || !tenantId) return
    const attempts = importAttempts.get(queryClient) ?? new Set<string>()
    importAttempts.set(queryClient, attempts)
    const attemptKey = `${tenantId}:${userKey}`
    const legacy = loadWidgets(storageKey)
    if (attempts.has(attemptKey) || legacy.length === 0) return
    attempts.add(attemptKey)
    void importLegacyWidgets(legacy).then((done) => {
      if (!done) return
      window.localStorage.removeItem(storageKey)
      void queryClient.invalidateQueries({ queryKey })
    })
  }, [loaded, tenantId, userKey, storageKey, queryClient, queryKey])

  const widgets = React.useMemo(() => query.data?.data ?? [], [query.data])
  const reload = React.useCallback(() => void query.refetch(), [query])

  return React.useMemo(
    () => ({ widgets, addWidget, removeWidget, isLoading: Boolean(tenantId) && load && query.isPending, isError: query.isError, reload }),
    [widgets, addWidget, removeWidget, tenantId, load, query.isPending, query.isError, reload],
  )
}
