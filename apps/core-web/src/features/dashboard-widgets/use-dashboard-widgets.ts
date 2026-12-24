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
import { defaultsRejectedKey, withCurrentTemplateHref } from '@/features/dashboard-widgets/default-widget-templates'
import { DashboardWidgetsScopeContext } from '@/features/dashboard-widgets/dashboard-widgets-scope'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

const STORAGE_PREFIX = 'acp:dashboard-widgets:'
export const MAX_WIDGETS = 30
const JSON_HEADERS = { 'Content-Type': 'application/json' }

type CreateDashboardWidgetInput = Omit<DashboardWidget, 'id' | 'createdAt'>
type DashboardWidgetChanges = Pick<
  DashboardWidget,
  'name' | 'displayType' | 'groupByField' | 'metricCalculation' | 'metricField'
>
type OfferDefaultsResult = components['schemas']['OfferDashboardWidgetDefaultsResponseDto']
type ImportResult = components['schemas']['ImportDashboardWidgetsResponseDto']

type DashboardWidgetsContextValue = {
  widgets: DashboardWidget[]
  /** Returns the id of the new widget. */
  addWidget: (input: CreateDashboardWidgetInput) => string
  /** Like `addWidget`, but the list changes only once the server accepted the widget; rejects otherwise. */
  createWidget: (input: CreateDashboardWidgetInput) => Promise<void>
  removeWidget: (id: string) => void
  updateWidget: (id: string, changes: DashboardWidgetChanges) => void
  /** Swaps a widget with another one (the visible neighbour when moving up/down). */
  swapWidgets: (idA: string, idB: string) => void
  restoreWidget: (widget: DashboardWidget, index: number) => void
  /**
   * Replaces the whole list in one step (reset to the role templates, and its undo). `keepPosition` sends the stored
   * creation times; otherwise the given order decides. Resolves false, with the old list back, when saving failed.
   */
  replaceWidgets: (next: DashboardWidget[], keepPosition: boolean, errorMessage: string) => Promise<boolean>
  /**
   * Server mode only: true once the role templates were offered to this user in this tenant (on any device);
   * undefined while loading and without a tenant (then the browser marker decides).
   */
  defaultsOffered?: boolean
  /** Server mode only: function of the member's employee record; picks the role templates. */
  employeeRole?: DashboardWidgetsListResponseDto['employeeRole']
  /** Server mode only: offers the templates once, in the given order; an empty list only records the offer. */
  offerDefaults?: (templates: CreateDashboardWidgetInput[]) => void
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

function writeMarker(key: string) {
  try {
    window.localStorage.setItem(key, '1')
  } catch {
    // Storage may be blocked: the next visit asks again.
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

/** Additive and idempotent on the server (duplicates are skipped): only for taking over a browser's old widgets. */
function postImport(widgets: DashboardWidget[]): Promise<ImportResult> {
  return fetchJsonWithAuth<ImportResult>('/api/dashboard-widgets/import', 'Failed to import dashboard widgets', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ widgets: widgets.map((widget) => ({ ...widgetFields(widget), createdAt: widget.createdAt })) }),
  })
}

/** Once per user and tenant on the server, in the given order; later calls change nothing. */
function postDefaults(widgets: DashboardWidget[]): Promise<OfferDefaultsResult> {
  return fetchJsonWithAuth<OfferDefaultsResult>('/api/dashboard-widgets/defaults', 'Failed to offer default dashboard widgets', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ widgets: widgets.map(widgetFields) }),
  })
}

/** Idempotent per id. `keepPosition` sends the original createdAt, so a restored widget returns to its old slot. */
function postWidget(widget: DashboardWidget, keepPosition = false): Promise<DashboardWidgetDto> {
  return fetchJsonWithAuth<DashboardWidgetDto>('/api/dashboard-widgets', 'Failed to create dashboard widget', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ id: widget.id, ...widgetFields(widget), ...(keepPosition ? { createdAt: widget.createdAt } : {}) }),
  })
}

/** The server replaces the caller's list in one transaction, in the given order. */
function postReplace(widgets: DashboardWidget[], keepPosition: boolean): Promise<void> {
  return fetchJsonWithAuth<void>('/api/dashboard-widgets/replace', 'Failed to replace dashboard widgets', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      widgets: widgets.map((widget) => ({ id: widget.id, ...widgetFields(widget), ...(keepPosition ? { createdAt: widget.createdAt } : {}) })),
    }),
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
 * `load: false` is for a consumer that does not need the list yet: the list toolbar asks for it only while its add dialog is open (duplicate hint), and then the legacy import below can run from a list page too.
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
    initialData: tenantId ? undefined : { data: loadWidgets(storageKey), defaultsOffered: true },
  })

  const patchList = React.useCallback(
    (update: (list: DashboardWidgetDto[]) => DashboardWidgetDto[]) => {
      const cached = queryClient.getQueryData<DashboardWidgetsListResponseDto>(queryKey)?.data
      const next = update(cached ?? (tenantId ? [] : loadWidgets(storageKey)))
      const current = queryClient.getQueryData<DashboardWidgetsListResponseDto>(queryKey)
      queryClient.setQueryData<DashboardWidgetsListResponseDto>(queryKey, { ...current, data: next, defaultsOffered: current?.defaultsOffered ?? true })
      if (!tenantId) writeLocalWidgets(storageKey, next)
    },
    [queryClient, queryKey, tenantId, storageKey],
  )

  /** Runs a server write: on failure `onError` undoes the optimistic change; the list is refetched either way. */
  const settle = React.useCallback(
    (request: Promise<unknown>, onError: (error: unknown) => void) => {
      void request.catch(onError).finally(() => queryClient.invalidateQueries({ queryKey }))
    },
    [queryClient, queryKey],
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
      if (tenantId) settle(postWidget(widget), (error) => rollbackWidget(widget.id, error))
      return widget.id
    },
    [patchList, rollbackWidget, settle, tenantId],
  )

  const createWidget = React.useCallback(
    async (input: CreateDashboardWidgetInput) => {
      const widget: DashboardWidget = { ...input, id: generateId(), createdAt: new Date().toISOString() }
      try {
        if (tenantId) await postWidget(widget)
        patchList((list) => [...list, widget])
      } finally {
        // After a refusal too: the refetched list shows a limit reached on another device.
        if (tenantId) void queryClient.invalidateQueries({ queryKey })
      }
    },
    [patchList, queryClient, queryKey, tenantId],
  )

  const offerDefaults = React.useCallback(
    (templates: CreateDashboardWidgetInput[]) => {
      if (!tenantId) return
      const previous = queryClient.getQueryData<DashboardWidgetsListResponseDto>(queryKey)
      const base = Date.now() - templates.length
      const widgets = templates.map((input, index) => ({ ...input, id: generateId(), createdAt: new Date(base + index).toISOString() }))
      // Templates are shown at once and replaced by the refetch; without templates the list on screen stays as it is.
      queryClient.setQueryData<DashboardWidgetsListResponseDto>(queryKey, {
        ...previous,
        data: templates.length > 0 ? widgets : (previous?.data ?? []),
        defaultsOffered: true,
      })
      settle(postDefaults(widgets), (error) => {
        // A read-only session cannot record the offer: remember it so this browser does not ask again.
        if (normalizeApiError(error)?.status === 403) writeMarker(defaultsRejectedKey(storageKey))
        if (previous) queryClient.setQueryData<DashboardWidgetsListResponseDto>(queryKey, previous)
      })
    },
    [queryClient, queryKey, settle, storageKey, tenantId],
  )

  const removeWidget = React.useCallback(
    (id: string) => {
      patchList((list) => list.filter((widget) => widget.id !== id))
      if (!tenantId) return
      settle(deleteWidget(id), (error) => toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetRemoveFailed'))))
    },
    [patchList, settle, tenantId],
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
      settle(postWidget(widget, true), (error) => rollbackWidget(widget.id, error))
    },
    [patchList, rollbackWidget, settle, tenantId],
  )

  const replaceWidgets = React.useCallback(
    async (next: DashboardWidget[], keepPosition: boolean, errorMessage: string) => {
      const previous = queryClient.getQueryData<DashboardWidgetsListResponseDto>(queryKey)?.data ?? []
      patchList(() => next)
      if (!tenantId) return true
      try {
        await postReplace(next, keepPosition)
        return true
      } catch (error) {
        patchList(() => previous)
        toast.error(getErrorMessage(error, errorMessage))
        return false
      } finally {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
    [patchList, queryClient, queryKey, tenantId],
  )

  /** Edits in place on the server: the widget keeps its id, link and slot. */
  const updateWidget = React.useCallback(
    (id: string, changes: DashboardWidgetChanges) => {
      const stored = (queryClient.getQueryData<DashboardWidgetsListResponseDto>(queryKey)?.data ?? []).find((widget) => widget.id === id)
      if (!stored) return
      // A new name must not bring an outdated template link back (AUT-2849).
      const original = withCurrentTemplateHref(stored)
      const updated = { ...original, ...changes }
      patchList((list) => list.map((widget) => (widget.id === id ? updated : widget)))
      if (!tenantId) return
      const { name, displayType, groupByField, metricCalculation, metricField } = updated
      settle(
        fetchJsonWithAuth<DashboardWidgetDto>(`/api/dashboard-widgets/${encodeURIComponent(id)}`, 'Failed to update dashboard widget', {
          method: 'PATCH',
          headers: JSON_HEADERS,
          body: JSON.stringify({ name, displayType, groupByField, metricCalculation, metricField }),
        }),
        (error) => {
          patchList((list) => list.map((widget) => (widget.id === id ? original : widget)))
          toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetSaveFailed')))
        },
      )
    },
    [patchList, settle, queryClient, queryKey, tenantId],
  )

  /** The server exchanges the positions of the two widgets in one step, so a move never loses a widget. */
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
      patchList(swapIn)
      if (!tenantId) return
      settle(
        fetchJsonWithAuth<void>('/api/dashboard-widgets/swap', 'Failed to move dashboard widget', {
          method: 'POST',
          headers: JSON_HEADERS,
          body: JSON.stringify({ firstId: idA, secondId: idB }),
        }),
        (error) => {
          patchList(swapIn)
          toast.error(getErrorMessage(error, i18n.t('common:dashboard.widgetSaveFailed')))
        },
      )
    },
    [patchList, settle, tenantId],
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

  const widgets = React.useMemo(() => (query.data?.data ?? []).map(withCurrentTemplateHref), [query.data])
  const defaultsOffered = tenantId ? query.data?.defaultsOffered : undefined
  const employeeRole = query.data?.employeeRole
  const reload = React.useCallback(() => void query.refetch(), [query])

  return React.useMemo(
    () => ({ widgets, addWidget, createWidget, removeWidget, updateWidget, swapWidgets, restoreWidget, replaceWidgets, storageKey, defaultsOffered, employeeRole, offerDefaults: tenantId ? offerDefaults : undefined, isLoading: Boolean(tenantId) && load && query.isPending, isError: query.isError, reload }),
    [widgets, addWidget, createWidget, removeWidget, updateWidget, swapWidgets, restoreWidget, replaceWidgets, storageKey, defaultsOffered, employeeRole, offerDefaults, tenantId, load, query.isPending, query.isError, reload],
  )
}
