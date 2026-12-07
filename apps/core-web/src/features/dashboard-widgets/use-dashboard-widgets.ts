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
type DashboardWidgetChanges = Pick<
  DashboardWidget,
  'name' | 'displayType' | 'groupByField' | 'metricCalculation' | 'metricField'
>
type ImportResult = components['schemas']['ImportDashboardWidgetsResponseDto']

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

/** True while this browser still holds pre-server widgets waiting for the additive import. */
export function hasLegacyWidgets(storageKey: string): boolean {
  return loadWidgets(storageKey).length > 0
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

/** 404 means already gone (removed on another device), which is what a delete asks for. */
async function deleteWidget(id: string): Promise<void> {
  try {
    await fetchJsonWithAuth<void>(`/api/dashboard-widgets/${encodeURIComponent(id)}`, 'Failed to delete dashboard widget', {
      method: 'DELETE',
    })
  } catch (error) {
    if (normalizeApiError(error)?.status !== 404) throw error
  }
}

/** Additive and idempotent on the server; keeps each widget's createdAt, so its slot in the list survives. */
function postImport(widgets: DashboardWidget[]): Promise<ImportResult> {
  return fetchJsonWithAuth<ImportResult>('/api/dashboard-widgets/import', 'Failed to import dashboard widgets', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ widgets: widgets.map((widget) => ({ ...widgetFields(widget), createdAt: widget.createdAt })) }),
  })
}

/** Takes over the widgets this browser kept before they moved to the server (additive, deduplicated by the server; the local copy is removed only after success). */
async function importLegacyWidgets(legacy: DashboardWidget[]): Promise<boolean> {
  try {
    const result = await postImport(legacy)
    if (result.imported > 0) toast.success(i18n.t('common:dashboard.widgetsImported', { count: result.imported }))
    return true
  } catch {
    // Keep the local copy: the next visit tries again.
    return false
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

  const rollbackWidget = React.useCallback(
    (id: string, error: unknown) => {
      patchList((list) => list.filter((entry) => entry.id !== id))
      toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetSaveFailed')))
    },
    [patchList],
  )

  const addWidget = React.useCallback(
    (input: CreateDashboardWidgetInput) => {
      const widget: DashboardWidget = { ...input, id: generateId(), createdAt: new Date().toISOString() }
      patchList((list) => [...list, widget].slice(-MAX_WIDGETS))
      if (!tenantId) return
      void fetchJsonWithAuth<DashboardWidgetDto>('/api/dashboard-widgets', 'Failed to create dashboard widget', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ id: widget.id, ...widgetFields(widget) }),
      })
        .catch((error) => rollbackWidget(widget.id, error))
        .finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [patchList, rollbackWidget, queryClient, queryKey, tenantId],
  )

  const removeWidget = React.useCallback(
    (id: string) => {
      patchList((list) => list.filter((widget) => widget.id !== id))
      if (!tenantId) return
      void deleteWidget(id)
        .catch((error) => {
          toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetRemoveFailed')))
        })
        .finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [patchList, queryClient, queryKey, tenantId],
  )

  const restoreWidget = React.useCallback(
    (widget: DashboardWidget, index: number) => {
      let restored = false
      patchList((list) => {
        if (list.some((entry) => entry.id === widget.id) || list.length >= MAX_WIDGETS) return list
        restored = true
        const next = [...list]
        next.splice(Math.min(Math.max(index, 0), next.length), 0, widget)
        return next
      })
      if (!restored || !tenantId) return
      // The import keeps the original createdAt, so the widget lands in its old slot of the createdAt-ordered list.
      void postImport([widget])
        .catch((error) => rollbackWidget(widget.id, error))
        .finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [patchList, rollbackWidget, queryClient, queryKey, tenantId],
  )

  /** The API has no update: replace the row via delete + import, keeping createdAt so the position survives. */
  const updateWidget = React.useCallback(
    (id: string, changes: DashboardWidgetChanges) => {
      const original = (queryClient.getQueryData<DashboardWidgetsListResponseDto>(queryKey)?.data ?? []).find((widget) => widget.id === id)
      if (!original) return
      const updated = { ...original, ...changes }
      patchList((list) => list.map((widget) => (widget.id === id ? updated : widget)))
      if (!tenantId) return
      void (async () => {
        try {
          await deleteWidget(id)
          await postImport([updated])
        } catch (error) {
          // The import is idempotent: it restores the original only if the delete went through.
          await postImport([original]).catch(() => undefined)
          patchList((list) => list.map((widget) => (widget.id === id ? original : widget)))
          toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetSaveFailed')))
        }
      })().finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [patchList, queryClient, queryKey, tenantId],
  )

  /** Order is createdAt on the server, so a swap exchanges the two timestamps (delete both, import crossed). */
  const swapWidgets = React.useCallback(
    (idA: string, idB: string) => {
      const swapIn = (list: DashboardWidgetDto[]) => {
        const a = list.findIndex((widget) => widget.id === idA)
        const b = list.findIndex((widget) => widget.id === idB)
        if (a < 0 || b < 0 || a === b) return list
        const next = [...list]
        ;[next[a], next[b]] = [next[b], next[a]]
        return next
      }
      const cached = queryClient.getQueryData<DashboardWidgetsListResponseDto>(queryKey)?.data ?? []
      const a = cached.find((widget) => widget.id === idA)
      const b = cached.find((widget) => widget.id === idB)
      if (!a || !b || idA === idB) return
      patchList(swapIn)
      if (!tenantId) return
      void (async () => {
        try {
          await deleteWidget(idA)
          await deleteWidget(idB)
          await postImport([{ ...a, createdAt: b.createdAt }, { ...b, createdAt: a.createdAt }])
        } catch (error) {
          await postImport([a, b]).catch(() => undefined)
          patchList(swapIn)
          toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetSaveFailed')))
        }
      })().finally(() => queryClient.invalidateQueries({ queryKey }))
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
    () => ({ widgets, addWidget, removeWidget, updateWidget, swapWidgets, restoreWidget, storageKey, isLoading: Boolean(tenantId) && load && query.isPending, isError: query.isError, reload }),
    [widgets, addWidget, removeWidget, updateWidget, swapWidgets, restoreWidget, storageKey, tenantId, load, query.isPending, query.isError, reload],
  )
}
