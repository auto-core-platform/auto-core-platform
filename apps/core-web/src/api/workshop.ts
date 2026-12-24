import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { getErrorCode, parseHttpError, throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { can, isMechanicProfile } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { fetchWithAuth } from './client'
import { vehicleKeys } from './vehicles'
import type { components } from './generated/openapi'
import type {
  CatalogSearchResponse,
  CostBearer,
  CreateWorkshopOrderPayload,
  LaborOperationSearchResponse,
  RegisterIntakePayload,
  WorkshopLineItemType,
  WorkshopOrder,
  WorkshopTask,
  WorkshopTaskLineItem,
  WorkshopPickPartsPayload,
  WorkshopPickPartsResponse,
  WorkshopSearchResponse,
  WorkshopTaskStatus,
} from './types'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import type { ApiErrorBody } from './api-error'
import { buildDataTableUrl } from './data-table-query'
import { MAX_LIST_PAGE_SIZE } from '@/lib/list-page-size'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import { readOffsetPage } from './cursor-recovery'
import { laborKeys } from './labor'
import { VEHICLE_NOTICES_QUERY_ROOT } from './vehicle-notice-query-root'
import { DETAIL_PREFETCH_GC_MS } from '@/lib/intent-prefetch'
import { isWorkshopTaskStatusUpdateOptimisticEligible } from '@/features/interaction/workshop-task-update-eligibility'
import { applyChecklistEdits, revertChecklistEdits } from '@/api/inspection-checklist-patch'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { downloadPdfFromGetUrl, type PollPdfOptions } from '@/lib/async-pdf'
import { throwApiResponseError } from './api-error'

const WORKSHOP_API = '/api/workshop'
const LABOR_API = '/api/labor'
const CATALOG_API = '/api/catalog'

export interface WorkshopTaskChecklist {
  id: string
  title: string
  items: Array<{
    id: string
    label_snapshot: string
    passed: boolean | null
    notes: string | null
  }>
}

type WorkshopApiError = Error & {
  status?: number
  data?: ApiErrorBody
}

export const workshopKeys = {
  all: ['workshop'] as const,
  orders: () => [...workshopKeys.all, 'orders'] as const,
  orderVatRates: (orderId: string | undefined) => [...workshopKeys.all, 'vat-rates', orderId] as const,
  ordersPage: (queryParams?: DataTableQueryParams) => [...workshopKeys.orders(), queryParams] as const,
  /** ADR-0035 infinite order list; its own family so an offset refresh never restarts the cursor chain. */
  orderCursorLists: () => [...workshopKeys.all, 'orders-cursor'] as const,
  orderCursorList: (params: Record<string, string | undefined>) =>
    [...workshopKeys.orderCursorLists(), params] as const,
  orderCappedCounts: () => [...workshopKeys.all, 'orders-capped-count'] as const,
  /** AUT-4021: under the capped counts, so a create resets it with them (AUT-2497). */
  orderAllViewCount: (search: string, digest: string | undefined) =>
    [...workshopKeys.orderCappedCounts(), 'all-view', search, digest] as const,
  orderCappedCount: (filters: Record<string, string | undefined>) =>
    [...workshopKeys.orderCappedCounts(), filters] as const,
  pickList: () => [...workshopKeys.all, 'pick-list'] as const,
  partRequests: () => [...workshopKeys.all, 'part-requests'] as const,
  pickListPage: (queryParams?: DataTableQueryParams, when?: PickListWhen) =>
    [...workshopKeys.pickList(), queryParams, when] as const,
  /** Every order detail; an issue or cancel of a part line refreshes them all. */
  details: () => [...workshopKeys.all, 'order'] as const,
  detail: (id: string) => [...workshopKeys.details(), id] as const,
  /** Under `pickList()`: every pick, conflict and part-request assignment that invalidates the queue refreshes the Fehlmenge badges too. */
  pickShortages: (orderIds: string[]) => [...workshopKeys.pickList(), 'shortages', ...orderIds] as const,
  pickAvailability: (id: string) => [...workshopKeys.all, 'pick-availability', id] as const,
  taskChecklist: (orderId: string, taskId: string) =>
    [...workshopKeys.all, 'taskChecklist', orderId, taskId] as const,
  order: (id: string) => workshopKeys.detail(id),
  cancelPreview: (id: string) => [...workshopKeys.order(id), 'cancel-preview'] as const,
  billingPreview: (id: string, signature: string) =>
    [...workshopKeys.detail(id), 'billing-preview', signature] as const,
  intakeChanges: (id: string) => [...workshopKeys.order(id), 'intake-changes'] as const,
  extraWorkIssued: (id: string) => [...workshopKeys.order(id), 'extra-work-issued'] as const,
  taskLineItemsSave: () => [...workshopKeys.all, 'task-line-items'] as const,
  search: (query: string) => [...workshopKeys.all, 'search', query] as const,
  planner: (from?: string, to?: string, bayId?: string) =>
    from && to
      ? [...workshopKeys.all, 'planner', from, to, bayId ?? 'all'] as const
      : ([...workshopKeys.all, 'planner'] as const),
  capacity: (weekStart?: string, siteId?: string) =>
    [...workshopKeys.all, 'capacity', weekStart ?? 'current', siteId ?? 'active'] as const,
  freeSlots: (search: unknown) => [...workshopKeys.all, 'free-slots', search] as const,
  settings: () => [...workshopKeys.all, 'settings'] as const,
  holidays: (from?: string, to?: string) =>
    [...workshopKeys.all, 'holidays', from ?? 'year', to ?? 'year'] as const,
  /** HR leave data re-charged by holiday changes (hrKeys.all lives in hr.ts, which imports this file). */
  hrLeaveAll: () => ['hr'] as const,
  holidaysAll: () => [...workshopKeys.all, 'holidays'] as const,
  boardResources: () => [...workshopKeys.all, 'board', 'resources'] as const,
  boardActive: () => [...workshopKeys.all, 'board', 'active'] as const,
  lastOdometer: (vehicleId: string) => [...workshopKeys.all, 'last-odometer', vehicleId] as const,
}

export function useWorkshopTaskChecklist(orderId: string, taskId: string) {
  return useQuery<WorkshopTaskChecklist>({
    queryKey: workshopKeys.taskChecklist(orderId, taskId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/checklist`,
      )
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to load checklist')
      return response.json()
    },
    enabled: Boolean(orderId && taskId),
  })
}

type UpdateWorkshopTaskChecklistVariables = {
  orderId: string
  taskId: string
  items: Array<{ id: string; passed?: boolean | null; notes?: string | null }>
}

const updateWorkshopTaskChecklistOptimistic = optimisticMutationOptions<
  WorkshopTaskChecklist,
  UpdateWorkshopTaskChecklistVariables
>({
  // Not prefixed by the query key on purpose: it still starts with [workshop], which realtime invalidates, so echo deferral works.
  mutationKey: [...workshopKeys.all, 'taskChecklist', 'update'],
  queryKey: ({ orderId, taskId }) => workshopKeys.taskChecklist(orderId, taskId),
  entityId: ({ items }) => items.map((item) => item.id).join(','),
  apply: (checklist, { items }) => applyChecklistEdits(checklist, items),
  revert: (checklist, { items }, snapshot) => revertChecklistEdits(checklist, items, snapshot),
})

export function useUpdateWorkshopTaskChecklist() {
  return useMutation({
    ...updateWorkshopTaskChecklistOptimistic,
    mutationFn: async (payload: UpdateWorkshopTaskChecklistVariables) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${payload.orderId}/tasks/${payload.taskId}/checklist`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: payload.items }),
        },
      )
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to save checklist')
      return response.json() as Promise<WorkshopTaskChecklist>
    },
  })
}

export type WorkshopSettingsResponse =
  components['schemas']['WorkshopSettingsResponseDto']
export type SaveWorkshopSettingsResponse =
  components['schemas']['SaveWorkshopSettingsResponseDto']
export type UpdateWorkshopSettingsPayload =
  components['schemas']['UpdateWorkshopSettingsDto']
export type WorkshopHoliday = components['schemas']['WorkshopHolidayDto']
export type CreateWorkshopHolidayPayload =
  components['schemas']['CreateWorkshopHolidayDto']
export type UpdateWorkshopHolidayPayload =
  components['schemas']['UpdateWorkshopHolidayDto']
export type HolidayLeaveRecalc = components['schemas']['HolidayLeaveRecalcDto']
export type CreateWorkshopHolidayResponse =
  components['schemas']['CreateWorkshopHolidayResponseDto']
export type ImportWorkshopHolidaysPayload =
  components['schemas']['ImportWorkshopHolidaysDto']
export type ImportWorkshopHolidaysResponse =
  components['schemas']['ImportWorkshopHolidaysResponseDto']
export type PlannerGridResponse = components['schemas']['PlannerGridResponseDto']
export type PlannerBooking = components['schemas']['PlannerBookingDto']
export type WorkshopCapacityWeek = components['schemas']['WorkshopCapacityWeekDto']
export type WorkshopCapacityBay = components['schemas']['WorkshopCapacityBayDto']
export type WorkshopCapacityMechanicCell = components['schemas']['WorkshopCapacityMechanicCellDto']
export type WorkshopCapacityCell = components['schemas']['WorkshopCapacityCellDto']
export type WorkshopCapacityOrder = components['schemas']['WorkshopCapacityOrderDto']

type WorkshopHolidayListResponse = {
  data: WorkshopHoliday[]
}

export function useWorkshopSettings() {
  return useQuery<WorkshopSettingsResponse>({
    queryKey: workshopKeys.settings(),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/settings`)
      if (!response.ok) throw new Error('Failed to fetch workshop settings')
      return response.json()
    },
  })
}

export function useUpdateWorkshopSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: UpdateWorkshopSettingsPayload) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update workshop settings')
      }
      return response.json() as Promise<SaveWorkshopSettingsResponse>
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(workshopKeys.settings(), settings)
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      // A changed rest day re-charges vacation, so HR leave data is stale as well.
      queryClient.invalidateQueries({ queryKey: workshopKeys.hrLeaveAll() })
    },
  })
}

export function useWorkshopHolidays(from?: string, to?: string, options?: { enabled?: boolean }) {
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const query = params.toString()

  return useQuery<WorkshopHolidayListResponse>({
    queryKey: workshopKeys.holidays(from, to),
    enabled: options?.enabled ?? true,
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/holidays${query ? `?${query}` : ''}`,
      )
      if (!response.ok) throw new Error('Failed to fetch workshop holidays')
      return response.json()
    },
  })
}

/** Holiday changes re-charge vacation, so HR leave data is stale as well. */
function invalidateHolidayData(queryClient: QueryClient) {
  return () => {
    queryClient.invalidateQueries({ queryKey: workshopKeys.holidaysAll() })
    queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
    queryClient.invalidateQueries({ queryKey: workshopKeys.hrLeaveAll() })
  }
}

export function useCreateWorkshopHoliday() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateWorkshopHolidayPayload) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/holidays`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to create holiday')
      }
      return response.json() as Promise<CreateWorkshopHolidayResponse>
    },
    onSuccess: invalidateHolidayData(queryClient),
  })
}

export function useUpdateWorkshopHoliday() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string
      payload: UpdateWorkshopHolidayPayload
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/holidays/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update holiday')
      }
      return response.json() as Promise<CreateWorkshopHolidayResponse>
    },
    onSuccess: invalidateHolidayData(queryClient),
  })
}

export function useDeleteWorkshopHoliday() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/holidays/${id}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to delete holiday')
      }
      return response.json() as Promise<HolidayLeaveRecalc>
    },
    onSuccess: invalidateHolidayData(queryClient),
  })
}

export function useImportWorkshopHolidays() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: ImportWorkshopHolidaysPayload = {}) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/holidays/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to import public holidays')
      }
      return response.json() as Promise<ImportWorkshopHolidaysResponse>
    },
    onSuccess: invalidateHolidayData(queryClient),
  })
}

export async function fetchWorkshopPlanner(from: string, to: string, bayId?: string): Promise<PlannerGridResponse> {
  const params = new URLSearchParams({ from, to })
  if (bayId) params.set('bayId', bayId)
  const response = await fetchWithAuth(`${WORKSHOP_API}/planner?${params.toString()}`)
  if (!response.ok) throw new Error('Failed to fetch workshop planner')
  return response.json()
}

export function useWorkshopPlanner(from: string, to: string, bayId?: string) {
  return useQuery<PlannerGridResponse>({
    queryKey: workshopKeys.planner(from, to, bayId),
    queryFn: () => fetchWorkshopPlanner(from, to, bayId),
    enabled: Boolean(from && to),
  })
}

/**
 * Bays x days for one week; `weekStart` is any date in the week. `siteId` is a view
 * filter (the active site stays unchanged); without it the active site is shown.
 */
export function useWorkshopCapacityWeek(weekStart?: string, siteId?: string) {
  const params = new URLSearchParams()
  if (weekStart) params.set('weekStart', weekStart)
  if (siteId) params.set('siteId', siteId)
  const query = params.toString()

  return useQuery<WorkshopCapacityWeek>({
    queryKey: workshopKeys.capacity(weekStart, siteId),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/capacity${query ? `?${query}` : ''}`)
      if (!response.ok) throw new Error('Failed to fetch workshop capacity')
      return response.json()
    },
    placeholderData: keepPreviousData,
  })
}

export const catalogKeys = {
  all: ['catalog'] as const,
  search: (query: string, workshopOrderId: string) =>
    [...catalogKeys.all, 'search', query, workshopOrderId] as const,
}

type WorkshopOrderResponse = {
  data: WorkshopOrder[]
  meta: {
    total: number
    page: number
    pageSize: number
    pageCount: number
  }
}

type RawWorkshopTask = Omit<WorkshopTask, 'lineItems' | 'mechanicNotes'> & {
  lineItems?: WorkshopTaskLineItem[]
  line_items?: WorkshopTaskLineItem[]
  mechanicNotes?: string | null
  mechanic_notes?: string | null
}

export type RawWorkshopOrder = Omit<WorkshopOrder, 'tasks'> & {
  tasks?: RawWorkshopTask[]
  orderNumber?: string
  reportedIssue?: string
  reported_issue?: string
  mechanicId?: string | null
  mechanic_id?: string | null
  bayId?: string | null
  bay_id?: string | null
  stagingLocationId?: string | null
  staging_location_id?: string | null
  scheduledStartAt?: string | null
  scheduled_start_at?: string | null
  scheduledEndAt?: string | null
  scheduled_end_at?: string | null
}

function normalizeTask(task: RawWorkshopTask): WorkshopTask {
  return {
    ...task,
    mechanicNotes: task.mechanicNotes ?? task.mechanic_notes ?? '',
    lineItems: task.lineItems ?? task.line_items ?? [],
  }
}

/** The API answers in snake_case; readers use either spelling (AUT-3822). */
function normalizeSchedule(order: RawWorkshopOrder) {
  const start = order.scheduled_start_at ?? order.scheduledStartAt ?? null
  const end = order.scheduled_end_at ?? order.scheduledEndAt ?? null
  return { scheduled_start_at: start, scheduledStartAt: start, scheduled_end_at: end, scheduledEndAt: end }
}

export function normalizeOrder(order: RawWorkshopOrder): WorkshopOrder {
  return {
    ...order,
    order_number: order.order_number ?? order.orderNumber ?? order.id,
    reportedIssue: order.reportedIssue ?? order.reported_issue ?? '',
    mechanicId: order.mechanicId ?? order.mechanic_id ?? null,
    mechanic_id: order.mechanic_id ?? order.mechanicId ?? null,
    ...normalizeSchedule(order),
    bayId: order.bayId ?? order.bay_id ?? null,
    bay_id: order.bay_id ?? order.bayId ?? null,
    stagingLocationId: order.stagingLocationId ?? order.staging_location_id ?? null,
    staging_location_id: order.staging_location_id ?? order.stagingLocationId ?? null,
    tasks: (order.tasks ?? []).map(normalizeTask),
  }
}

async function parseErrorResponse(response: Response, fallbackMessage: string): Promise<WorkshopApiError> {
  return parseHttpError(response, fallbackMessage)
}

/** Old links and saved views put the search into these filters; the offset and the cursor list read them alike. */
export const WORKSHOP_ORDER_SEARCH_FILTER_FIELDS = ['order_number', 'id', 'customer.first_name', 'customer.last_name', 'vehicle.make', 'vehicle.model', 'vehicle.plate']

export function useWorkshopOrders(
  queryParams?: DataTableQueryParams,
  /** Order list only: offset fallback under the scope gate (`scopeDigest`) and the offset-latch handoff (ADR-0038). */
  options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string; exactFilterMap?: Record<string, string> },
) {
  const scopeDigest = options?.scopeDigest
  return useQuery<WorkshopOrderResponse>({
    queryKey: scopedOffsetKey(workshopKeys.ordersPage(queryParams), scopeDigest),
    enabled: options?.enabled ?? true,
    ...(options?.fresh ? { staleTime: 0 } : {}),
    placeholderData: keepPreviousData,
    queryFn: () => readScopedOffset(scopeDigest, () => readOffsetPage(options?.offsetEpisodeKey, queryParams?.page, () =>
      fetchWorkshopOrdersPage(queryParams, options?.exactFilterMap),
    )),
  })
}

async function fetchWorkshopOrdersPage(
  queryParams?: DataTableQueryParams,
  exactFilterMap: Record<string, string> = { customer_id: 'customerId', vehicle_id: 'vehicleId' },
): Promise<WorkshopOrderResponse> {
  const url = buildDataTableUrl(`${WORKSHOP_API}/orders`, queryParams, {
    searchFallbackFilterFields: WORKSHOP_ORDER_SEARCH_FILTER_FIELDS,
    exactFilterMap,
  })
  const response = await fetchWithAuth(url)
  if (!response.ok) throw new Error('Failed to fetch workshop orders')
  const json = await response.json()
  return {
    ...json,
    data: (json.data ?? []).map(normalizeOrder),
  }
}

/** Every order of the filtered and sorted offset list, page by page with the API maximum, cut at `cap` rows. */
export async function fetchAllWorkshopOrders(
  queryParams: DataTableQueryParams,
  options: { cap: number; scopeDigest?: string; exactFilterMap?: Record<string, string> },
): Promise<{ rows: WorkshopOrder[]; capped: boolean }> {
  const rows: WorkshopOrder[] = []
  let page = 1
  let meta: WorkshopOrderResponse['meta']
  do {
    const result = await readScopedOffset(options.scopeDigest, () =>
      fetchWorkshopOrdersPage({ ...queryParams, page, pageSize: MAX_LIST_PAGE_SIZE }, options.exactFilterMap),
    )
    rows.push(...result.data)
    meta = result.meta
    page += 1
  } while (page <= (meta?.pageCount ?? 1) && rows.length < options.cap)
  return { rows: rows.slice(0, options.cap), capped: (meta?.total ?? rows.length) > options.cap }
}

/** AUT-2051: one request per page; the API filters (open pick quantity, site), sorts and pages. */
export function useWorkshopPickList(queryParams?: DataTableQueryParams, when: PickListWhen = 'all') {
  return useQuery<WorkshopOrderResponse>({
    queryKey: workshopKeys.pickListPage(queryParams, when),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const url = buildDataTableUrl(`${WORKSHOP_API}/pick-list`, queryParams, {
        searchFallbackFilterFields: WORKSHOP_ORDER_SEARCH_FILTER_FIELDS,
        // Pick progress facet (open, partial): the API filters it.
        exactFilterMap: { pickState: 'pickState' },
        extraParams: when === 'all' ? undefined : { when },
      })
      const response = await fetchWithAuth(url)
      if (!response.ok) throw new Error('Failed to fetch workshop pick list')
      const json = await response.json()
      return {
        ...json,
        data: (json.data ?? []).map(normalizeOrder),
      }
    },
  })
}

/** AUT-4079 day filter of the pick queue; `tomorrow` is the next working day. */
export type PickListWhen = 'today' | 'tomorrow' | 'all'

/** AUT-4079: the box of a cancelled order is empty again, so its tote is free. */
export function useConfirmPickBoxReturned() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'pick-box', 'returned'],
    mutationFn: async (orderId: string) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${encodeURIComponent(orderId)}/pick-box-returned`,
        { method: 'POST' },
      )
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to confirm the returned box')
    },
    onSuccess: (_result, orderId) => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
    },
  })
}

export const WORKSHOP_ORDER_DETAIL_STALE_MS = 30_000

export function workshopOrderDetailQueryOptions(id: string) {
  return {
    queryKey: workshopKeys.detail(id),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}`)
      // Status and body stay on the error: the page tells "not found" from "other site" and "not loaded" (AUT-4020).
      if (!response.ok) await throwApiResponseError(response, 'Failed to fetch workshop order')
      const json = await response.json()
      return normalizeOrder(json)
    },
    staleTime: WORKSHOP_ORDER_DETAIL_STALE_MS,
    gcTime: DETAIL_PREFETCH_GC_MS,
  }
}

/** The stored order right now, past the cache: the other person's version after a 409 (AUT-4018). */
export function fetchLatestWorkshopOrder(id: string): Promise<WorkshopOrder> {
  return workshopOrderDetailQueryOptions(id).queryFn()
}

export function useWorkshopOrder(id: string) {
  return useQuery<WorkshopOrder>({
    ...workshopOrderDetailQueryOptions(id),
    enabled: !!id,
  })
}

/** VAT rates an invoice draft of this order gets; the checkout preview shows them (AUT-4343). */
export function useWorkshopOrderVatRates(orderId: string | undefined) {
  return useQuery({
    queryKey: workshopKeys.orderVatRates(orderId),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/vat-rates`)
      if (!response.ok) throw new Error('Failed to fetch VAT rates')
      return (await response.json()) as components['schemas']['WorkshopOrderVatRatesResponseDto']
    },
    enabled: !!orderId,
  })
}

export const useWorkshopSearch = (query: string) => {
  return useQuery<WorkshopSearchResponse>({
    queryKey: workshopKeys.search(query),
    queryFn: async () => {
      if (!query || query.length < 2) return { data: { vehicles: [], customers: [] }, meta: { total: 0, page: 1, limit: 0, totalPages: 0 } }
      const response = await fetchWithAuth(`${WORKSHOP_API}/search?q=${encodeURIComponent(query)}`)
      if (!response.ok) throw new Error('Failed to search')
      return response.json()
    },
    enabled: query.length >= 2,
  })
}

export const useLaborSearch = (
  query: string,
  workshopOrderId: string,
  enabled = true,
) => {
  const normalizedQuery = query.trim().toLowerCase()
  const normalizedWorkshopOrderId = workshopOrderId.trim()
  return useQuery<LaborOperationSearchResponse>({
    queryKey: laborKeys.search(normalizedQuery, normalizedWorkshopOrderId),
    queryFn: async () => {
      if (!normalizedQuery || !normalizedWorkshopOrderId) {
        return { data: [], meta: { total: 0, limit: 20 } }
      }
      const response = await fetchWithAuth(
        `${LABOR_API}/search?q=${encodeURIComponent(normalizedQuery)}&workshopOrderId=${encodeURIComponent(normalizedWorkshopOrderId)}`,
      )
      if (!response.ok) throw new Error('Failed to search labor operations')
      return response.json()
    },
    enabled: enabled && normalizedQuery.length >= 2 && !!normalizedWorkshopOrderId,
  })
}

export const useCatalogSearch = (
  query: string,
  workshopOrderId: string,
  enabled = true,
) => {
  const normalizedQuery = query.trim().toLowerCase()
  const normalizedWorkshopOrderId = workshopOrderId.trim()
  return useQuery<CatalogSearchResponse>({
    queryKey: catalogKeys.search(normalizedQuery, normalizedWorkshopOrderId),
    queryFn: async () => {
      if (!normalizedQuery || !normalizedWorkshopOrderId) {
        return { labor: [], parts: [], meta: { laborCount: 0, partCount: 0, limit: 20 } }
      }
      const response = await fetchWithAuth(
        `${CATALOG_API}/search?q=${encodeURIComponent(normalizedQuery)}&workshopOrderId=${encodeURIComponent(normalizedWorkshopOrderId)}`,
      )
      if (!response.ok) throw new Error('Failed to search catalog')
      return response.json()
    },
    enabled: enabled && normalizedQuery.length >= 2 && !!normalizedWorkshopOrderId,
  })
}

export interface LastKnownOdometerResponse {
  odometer: number | null
  recordedAt: string | null
  orderNumber: string | null
  source: 'ORDER' | 'VEHICLE' | null
}

/** Last known odometer of a vehicle (newest order reading, else the vehicle record). */
export function useLastKnownOdometer(vehicleId: string) {
  return useQuery<LastKnownOdometerResponse>({
    queryKey: workshopKeys.lastOdometer(vehicleId),
    enabled: !!vehicleId,
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/last-odometer?vehicleId=${encodeURIComponent(vehicleId)}`)
      if (!response.ok) throw new Error('Failed to fetch last odometer')
      return response.json()
    },
  })
}

/**
 * A booked or cancelled order changes the stand of a warranty-due case (AUT-3663). The infinite list never refetches by
 * itself (ADR-0035), so its cached pages are dropped and the next visit loads them anew. A list on screen is only
 * marked outdated. The key is the root of `vehicleGewaehrleistungKeys`, spelled out: importing `./vehicle-stock` here
 * would pull it into the startup bundle.
 */
export function dropGewaehrleistungDueLists(queryClient: QueryClient): void {
  const queryKey = ['vehicle-gewaehrleistung']
  queryClient.removeQueries({ queryKey, type: 'inactive' })
  void queryClient.invalidateQueries({ queryKey })
}

export const useCreateWorkshopOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateWorkshopOrderPayload) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to create workshop order')
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      // The infinite list never refetches by itself: invalidation offers "Liste aktualisieren" (ADR-0035 §7).
      queryClient.invalidateQueries({ queryKey: workshopKeys.orderCursorLists() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      // AUT-3662: the due list shows the open §57a order of a vehicle.
      queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() })
      dropGewaehrleistungDueLists(queryClient)
      // The new reading is now the last known one for this vehicle.
      if (order.vehicle_id) queryClient.invalidateQueries({ queryKey: workshopKeys.lastOdometer(order.vehicle_id) })
    },
  })
}

/** Someone else changed the appointment: show the current one at once (AUT-4121). */
function refreshAfterScheduleConflict(queryClient: QueryClient, error: unknown) {
  if (getErrorCode(error) !== 'WORKSHOP_SCHEDULE_CHANGED') return
  queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
  return queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
}

export const useUpdateWorkshopOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'update'],
    mutationFn: async ({
      id,
      notes,
      reportedIssue,
      bayId,
      mechanicId,
      scheduledStartAt,
      scheduledEndAt,
      billToCustomerId,
      pickupPromisedAt,
      expectedBayId,
      expectedScheduledStartAt,
      expectedScheduledEndAt,
      expectedPickupPromisedAt,
      ...intakeValues
    }: {
      id: string
      /** The appointment the caller saw (AUT-4121); the move answers 409 when it changed. */
      expectedBayId?: string
      expectedScheduledStartAt?: string | null
      expectedScheduledEndAt?: string | null
      notes?: string
      reportedIssue?: string
      /** Pickup promised to the customer (ISO); null clears it. */
      pickupPromisedAt?: string | null
      /** AUT-4018: the promise the editor started from; a different stored one is refused with 409. */
      expectedPickupPromisedAt?: string | null
      bayId?: string
      mechanicId?: string | null
      scheduledStartAt?: string
      scheduledEndAt?: string
      /** The payer; null clears it. Refused once the order is invoiced. */
      billToCustomerId?: string | null
      /** Values taken at intake (AUT-3909); null removes the phone number or the approval limit. */
      callbackPhone?: string | null
      approvalLimitCents?: number | null
      odometer?: number
      fuelLevel?: number
      confirmLowerOdometer?: boolean
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes,
          reportedIssue,
          bayId,
          mechanicId,
          scheduledStartAt,
          scheduledEndAt,
          billToCustomerId,
          pickupPromisedAt,
          expectedBayId,
          expectedScheduledStartAt,
          expectedScheduledEndAt,
          expectedPickupPromisedAt,
          ...intakeValues,
        }),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update workshop order')
      }
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
      // The intake history lives under the detail key, and a corrected odometer is the new last known one.
      queryClient.invalidateQueries({ queryKey: workshopKeys.intakeChanges(order.id) })
      if (order.vehicle_id) queryClient.invalidateQueries({ queryKey: workshopKeys.lastOdometer(order.vehicle_id) })
      // A moved appointment changes the stand of a warranty-due case.
      dropGewaehrleistungDueLists(queryClient)
      // Awaited: the planner sends the appointment it shows with the next move (AUT-4121).
      return queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
    },
    // A refused save means the page shows an outdated order.
    onError: (error, { id }) => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.order(id) })
      return refreshAfterScheduleConflict(queryClient, error)
    },
  })
}

type UpdateWorkshopOrderNotesVariables = {
  id: string
  notes?: string
  reportedIssue?: string
  /** AUT-1938: null clears the priority. */
  priority?: WorkshopOrder['priority']
  /** AUT-4018: the value the edit started from, per sent field. */
  expectedNotes?: string
  expectedReportedIssue?: string
  expectedPriority?: WorkshopOrder['priority']
  /** A pickup time chosen in the conflict dialog. */
  pickupPromisedAt?: string | null
  expectedPickupPromisedAt?: string | null
}

// Internal notes and the reported issue are stored verbatim (no shared resource, numbering or price), so unlike the
// bay / mechanic / schedule patches of useUpdateWorkshopOrder they are optimistic (ADR-0036 R1). A separate hook,
// because the helper serialises one mutationKey and planner reschedules of different orders must stay parallel.
const updateWorkshopOrderNotesOptimistic = optimisticMutationOptions<WorkshopOrder, UpdateWorkshopOrderNotesVariables>({
  queryKey: (variables) => workshopKeys.detail(variables.id),
  mutationKey: [...workshopKeys.all, 'order-notes'],
  entityId: (variables) => variables.id,
  apply: (order, { notes, reportedIssue, priority }) => ({
    ...order,
    ...(notes !== undefined && { notes }),
    ...(reportedIssue !== undefined && { reportedIssue }),
    ...(priority !== undefined && { priority }),
  }),
  revert: (order, { notes, reportedIssue, priority }, snapshot) => ({
    ...order,
    ...(notes !== undefined && { notes: snapshot.notes }),
    ...(reportedIssue !== undefined && { reportedIssue: snapshot.reportedIssue }),
    ...(priority !== undefined && { priority: snapshot.priority }),
  }),
})

export const useUpdateWorkshopOrderNotes = () => {
  const queryClient = useQueryClient()
  return useMutation({
    ...updateWorkshopOrderNotesOptimistic,
    mutationFn: async ({ id, ...patch }: UpdateWorkshopOrderNotesVariables) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update workshop order')
      }
      return normalizeOrder(await response.json())
    },
    // The helper reconciles the text on settle; only the committed version is merged here, which the notes Undo compares.
    onSuccess: (order) => {
      queryClient.setQueryData(workshopKeys.order(order.id), (cached: WorkshopOrder | undefined) =>
        cached && { ...cached, updatedAt: order.updatedAt },
      )
    },
  })
}

export interface CancelWorkshopOrderReturnLocation {
  id: string
  code: string
  name: string
}

export interface CancelWorkshopOrderPreviewItem {
  reservationId: string
  lineItemId: string
  itemNo: string | null
  description: string
  quantity: number
  unit: string | null
  originLocation: CancelWorkshopOrderReturnLocation | null
  defaultLocation: CancelWorkshopOrderReturnLocation | null
  resolvedLocation: CancelWorkshopOrderReturnLocation | null
  resolutionSource: 'origin' | 'default' | 'none'
}

export interface CancelWorkshopOrderPreviewResponse {
  stagedParts: CancelWorkshopOrderPreviewItem[]
  customerNotice?: { email: string } | null
}

export type CancelWorkshopOrderInput =
  | string
  | {
      id: string
      returnLocationId?: string
      returnLocations?: Array<{ reservationId: string; locationId: string }>
      notifyCustomer?: boolean
      customerMessage?: string
    }

export const useWorkshopOrderCancelPreview = (orderId: string, enabled: boolean) =>
  useQuery<CancelWorkshopOrderPreviewResponse>({
    queryKey: workshopKeys.cancelPreview(orderId),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/cancel-preview`)
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to load staged parts for cancellation')
      return response.json()
    },
    enabled: Boolean(orderId) && enabled,
    // Who gets the cancellation email depends on the clock and the order: never reuse an earlier answer.
    gcTime: 0,
  })

/** Cancels an order before work starts (SCHEDULED/INTAKE). The server enforces the same rules and permissions. */
export const useCancelWorkshopOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'cancel'],
    mutationFn: async (input: CancelWorkshopOrderInput) => {
      const id = typeof input === 'string' ? input : input.id
      const body =
        typeof input === 'string'
          ? undefined
          : JSON.stringify({
              ...(input.returnLocationId ? { returnLocationId: input.returnLocationId } : {}),
              ...(input.returnLocations?.length ? { returnLocations: input.returnLocations } : {}),
              ...(input.notifyCustomer
                ? { notifyCustomer: true, customerMessage: input.customerMessage }
                : {}),
            })
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}/cancel`, {
        method: 'POST',
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body } : {}),
      })
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to cancel workshop order')
      return normalizeOrder(await response.json())
    },
    onSuccess: (order) => {
      // Cancelling releases the planned campaign and recall notices of the order.
      queryClient.invalidateQueries({ queryKey: VEHICLE_NOTICES_QUERY_ROOT })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
      dropGewaehrleistungDueLists(queryClient)
    },
  })
}

export const useUndoWorkshopOrderNotes = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'notes', 'undo'],
    mutationFn: async ({
      id,
      previousNotes,
      expectedUpdatedAt,
    }: {
      id: string
      previousNotes: string | null
      expectedUpdatedAt: string
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}/notes/undo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previousNotes, expectedUpdatedAt }),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to undo workshop order notes')
      }
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
    },
  })
}

export const useCreateWorkshopTask = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ orderId, title }: { orderId: string; title: string }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      })
      if (!response.ok) throw new Error('Failed to create task')
      return response.json()
    },
    onSuccess: (_task, { orderId }) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    },
  })
}

type UpdateWorkshopTaskVariables = {
  orderId: string
  taskId: string
  title?: string
  status?: WorkshopTaskStatus
  mechanicNotes?: string
  costBearer?: CostBearer
  /** AUT-4204: the claim the task is billed for. */
  warrantyClaimId?: string
  /** AUT-2023: reason to complete the order although its estimate was not approved. */
  estimateOverrideReason?: string
  /** AUT-2624: true sends the ready email to the confirmed address when this update completes the order. */
  notifyCustomer?: boolean
  /** AUT-3185: true ends the time a mechanic still has running on the task. */
  endOpenLabor?: boolean
}

function patchWorkshopOrderTask(
  order: WorkshopOrder,
  taskId: string,
  status: WorkshopTaskStatus,
): WorkshopOrder {
  return {
    ...order,
    tasks: (order.tasks ?? []).map((task) =>
      task.id === taskId ? { ...task, status, done: status === 'DONE' } : task,
    ),
  }
}

const updateWorkshopTaskOptimistic = optimisticMutationOptions<
  WorkshopOrder,
  UpdateWorkshopTaskVariables
>({
  queryKey: (variables) => workshopKeys.detail(variables.orderId),
  mutationKey: [...workshopKeys.all, 'task-status'],
  entityId: ({ taskId }) => taskId,
  shouldOptimistic: isWorkshopTaskStatusUpdateOptimisticEligible,
  apply: (order, { taskId, status }) =>
    status === undefined ? order : patchWorkshopOrderTask(order, taskId, status),
  revert: (order, { taskId }, snapshot) => {
    const previous = (snapshot.tasks ?? []).find((task) => task.id === taskId)
    if (!previous) return order
    return patchWorkshopOrderTask(order, taskId, previous.status)
  },
})

export const useUpdateWorkshopTask = () => {
  const queryClient = useQueryClient()
  return useMutation({
    ...updateWorkshopTaskOptimistic,
    mutationFn: async (variables: UpdateWorkshopTaskVariables) => {
      const { orderId, taskId, ...body } = variables
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update task')
      }
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (_order, variables) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      if (variables.costBearer !== undefined) {
        queryClient.invalidateQueries({ queryKey: workshopKeys.detail(variables.orderId) })
        return
      }
      if (variables.status === undefined) {
        const mergeNotes = (current: WorkshopOrder | undefined): WorkshopOrder | undefined => {
          if (!current) return current
          return {
            ...current,
            tasks: current.tasks?.map((task) =>
              task.id === variables.taskId
                ? { ...task, mechanicNotes: variables.mechanicNotes ?? task.mechanicNotes }
                : task,
            ),
          }
        }
        queryClient.setQueryData(workshopKeys.detail(variables.orderId), mergeNotes)
        queryClient.setQueryData(workshopKeys.order(variables.orderId), mergeNotes)
      }
    },
  })
}

export const useDeleteWorkshopTask = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ orderId, taskId }: { orderId: string; taskId: string }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.deleteTaskFailed'))
      }
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (order) => {
      // Deleting a campaign task releases its planned notice.
      queryClient.invalidateQueries({ queryKey: VEHICLE_NOTICES_QUERY_ROOT })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
    },
    onSettled: (_order, _error, { orderId }) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    },
  })
}

export type ReplaceWorkshopTaskLineItemPayload = {
  id?: string
  type: WorkshopLineItemType
  itemNo: string
  description: string
  qty: number
  unitPrice: number
  laborOperationId?: string | null
  standardAw?: number | null
  actualHours?: number | null
  internalCostRate?: number | null
  catalogItemId?: string | null
  standardTimeSource?: 'VEHICLE' | 'GENERAL' | 'CHOSEN'
  standardTimeFitmentId?: string
  taxRate?: number
  taxReason?: string | null
}

export const useReplaceWorkshopTaskLineItems = () => {
  const queryClient = useQueryClient()
  return useMutation<
    WorkshopOrder,
    WorkshopApiError,
    {
      orderId: string
      taskId: string
      expectedLineItemsVersion: number
      items: ReplaceWorkshopTaskLineItemPayload[]
      returnLocationId?: string
    }
  >({
    mutationKey: workshopKeys.taskLineItemsSave(),
    mutationFn: async ({
      orderId,
      taskId,
      expectedLineItemsVersion,
      items,
      returnLocationId,
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/line-items`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedLineItemsVersion,
          items,
          ...(returnLocationId ? { returnLocationId } : {}),
        }),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update task line items')
      }
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
    },
  })
}

export interface WorkshopPickAvailabilityLocation {
  id: string
  code: string
  name: string
  parentName: string | null
}

export interface WorkshopPickAvailabilityLine {
  workshopTaskLineItemId: string
  remaining: string
  shortage: string
  /** Quantity an open reservation already holds for the line. */
  reserved: string
  /** Free stock of the article at the active site. */
  available: string
  /** Quantity bound to a requisition or purchase order; not pickable until released (AUT-2762). */
  ordered: string
  /** Part of `ordered` that "Aus Lager nehmen" can release (not yet received or staged). */
  releasable: string
  /** Purchase order carrying the ordered quantity; null while only requisitioned. */
  purchaseOrder: { id: string; number: string } | null
  /** Source bin (reservation bin, else bin with most free stock); null without stock. */
  location: WorkshopPickAvailabilityLocation | null
}

/** Fehlmenge per pickable line (stock at the active site that no reservation covers). */
export function useWorkshopPickAvailability(orderId: string | null, enabled: boolean) {
  return useQuery<{ lines: WorkshopPickAvailabilityLine[] }>({
    queryKey: workshopKeys.pickAvailability(orderId ?? ''),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/pick-availability`)
      if (!response.ok) throw new Error('Failed to fetch pick availability')
      return response.json()
    },
    enabled: enabled && !!orderId,
  })
}

/** "Aus Lager nehmen": releases the ordered quantity of a part line so free stock can be picked (AUT-2762). */
export const useReleaseOrderedPickLine = () => {
  const queryClient = useQueryClient()
  return useMutation<{ lineId: string; released: string }, WorkshopApiError, { orderId: string; lineId: string }>({
    mutationKey: [...workshopKeys.all, 'pick-line', 'release-ordered'],
    mutationFn: ({ orderId, lineId }) =>
      postPickRequest(
        `${WORKSHOP_API}/orders/${orderId}/pick-lines/${lineId}/release-ordered`,
        i18n.t('workshop:pick.drawer.takeFromStockFailed'),
      ),
    onSuccess: (_result, { orderId }) => invalidatePickQueries(queryClient, orderId),
  })
}

/** Orders of the visible queue page that have a Fehlmenge: one request for the whole page. */
export function useWorkshopPickShortages(orderIds: string[], allowed = true) {
  return useQuery<{ shortageOrderIds: string[] }>({
    queryKey: workshopKeys.pickShortages(orderIds),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/pick-shortages?orderIds=${orderIds.join(',')}`)
      if (!response.ok) throw new Error('Failed to fetch pick shortages')
      return response.json()
    },
    enabled: allowed && orderIds.length > 0,
    retry: false,
  })
}

async function postPickRequest<T>(url: string, fallbackMessage: string, payload?: unknown): Promise<T> {
  const response = await fetchWithAuth(
    url,
    payload === undefined
      ? { method: 'POST' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
  )
  if (!response.ok) throw await parseErrorResponse(response, fallbackMessage)
  return response.json()
}

function invalidatePickQueries(queryClient: QueryClient, orderId: string) {
  queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
  queryClient.invalidateQueries({ queryKey: workshopKeys.pickAvailability(orderId) })
  queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
}

export const usePickWorkshopParts = () => {
  const queryClient = useQueryClient()
  return useMutation<WorkshopPickPartsResponse, WorkshopApiError, { orderId: string; payload: WorkshopPickPartsPayload }>({
    mutationFn: ({ orderId, payload }) =>
      postPickRequest(`${WORKSHOP_API}/orders/${orderId}/pick-parts`, i18n.t('workshop:pick.drawer.failed'), payload),
    onSuccess: (_result, { orderId }) => {
      invalidatePickQueries(queryClient, orderId)
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    },
  })
}

export const useCreateInvoiceFromWorkshopOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (orderId: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/create-invoice`, {
        method: 'POST',
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.createInvoiceFailed'))
      }
      return response.json()
    },
    onSuccess: (_invoice, orderId) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
    },
  })
}

export const useRegisterIntake = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: RegisterIntakePayload) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('quickRegister.error', { ns: 'workshop' }))
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}

export function useGenerateWorkshopPdf() {
  return useMutation({
    mutationFn: async (orderId: string) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${orderId}/pdf`,
        { method: 'POST' },
      )
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.generatePdfFailed'))
      }
      return response.json() as Promise<{
        message?: string
        enqueued?: boolean
        success?: boolean
        cached?: boolean
      }>
    },
  })
}

export async function downloadWorkshopPdf(
  orderId: string,
  options?: { poll?: boolean; pollOptions?: PollPdfOptions },
): Promise<Blob> {
  return downloadPdfFromGetUrl(`${WORKSHOP_API}/orders/${orderId}/pdf`, options)
}

// ─── Board API ────────────────────────────────────────────────────────────────

export type WorkshopResourcesResponse = components['schemas']['WorkshopResourcesResponseDto']
export type BoardOrder = components['schemas']['BoardOrderDto']
export type BoardCompletedOrder = components['schemas']['BoardCompletedOrderDto']
export type BoardActiveResponse = components['schemas']['BoardActiveResponseDto']
export type AssignBoardPayload = components['schemas']['AssignBoardDto']

// Derived union type from the generated enum so consumers can reference it directly
export type PartsStatus = BoardOrder['partsStatus']

export type BoardAssignmentTarget = {
  kind: 'mechanic' | 'bay'
  id: string
  label: string
}

export const boardKeys = {
  all: ['workshop'] as const,
  resources: (date?: string) => (date ? ([...workshopKeys.boardResources(), date] as const) : workshopKeys.boardResources()),
  /** Without a day this is the prefix of every board day (invalidation, optimistic patches). */
  active: (date?: string) => (date ? ([...workshopKeys.boardActive(), date] as const) : workshopKeys.boardActive()),
}

/**
 * Mechanics and bays need `workshop.board.read`; without it no request is sent and the lists stay empty.
 * Mechanic-mode sessions (TECH) may only call @MechanicAccessible endpoints, so they never request it either (AUT-1496).
 */
export function useWorkshopResources(date?: string) {
  const access = useAccess()
  return useQuery<WorkshopResourcesResponse>({
    enabled: can(access, 'workshop.board.read') && !isMechanicProfile(access),
    queryKey: boardKeys.resources(date),
    queryFn: async () => {
      const query = date ? `?date=${encodeURIComponent(date)}` : ''
      const response = await fetchWithAuth(`${WORKSHOP_API}/resources${query}`)
      if (!response.ok) throw new Error('Failed to fetch workshop resources')
      return response.json()
    },
  })
}

/**
 * `date` (YYYY-MM-DD, Europe/Vienna) picks the board day; the server defaults to today. `includeDone` adds orders
 * finished that day (status view) and has its own cache entry under the same prefix.
 */
export function useBoardActive(date?: string, includeDone = false) {
  return useQuery<BoardActiveResponse>({
    queryKey: includeDone ? [...boardKeys.active(date), 'with-done'] : boardKeys.active(date),
    queryFn: async () => {
      const params = new URLSearchParams()
      if (date) params.set('date', date)
      if (includeDone) params.set('includeDone', 'true')
      const query = params.size > 0 ? `?${params.toString()}` : ''
      const response = await fetchWithAuth(`${WORKSHOP_API}/board/active${query}`)
      if (!response.ok) throw new Error('Failed to fetch active board')
      return response.json()
    },
    placeholderData: keepPreviousData,
  })
}

/**
 * Server-confirmed (ADR-0036 R1): bay and mechanic availability is validated on the server, so nothing is patched
 * before it answers. The caller shows pending on the card and the target column.
 */
export function useAssignBoard() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...boardKeys.active(), 'assign'],
    mutationFn: async (payload: AssignBoardPayload) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/board/assign`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to assign board')
      return response.json()
    },
    onSuccess: (
      updated: Partial<BoardOrder> & { id?: string; stagingLocationId?: string | null; updatedAt?: string; bayNextBookedAt?: string | null },
    ) => {
      if (!updated?.id) return
      queryClient.setQueryData<WorkshopOrder>(workshopKeys.detail(updated.id), (current) => {
        if (!current) return current
        return {
          ...current,
          ...(updated.status !== undefined && { status: updated.status }),
          ...(updated.mechanicId !== undefined && {
            mechanicId: updated.mechanicId,
            mechanic_id: updated.mechanicId,
          }),
          ...(updated.bayId !== undefined && {
            bayId: updated.bayId,
            bay_id: updated.bayId,
          }),
          ...(updated.stagingLocationId !== undefined && {
            stagingLocationId: updated.stagingLocationId,
            staging_location_id: updated.stagingLocationId,
          }),
          ...(updated.updatedAt !== undefined && { updatedAt: updated.updatedAt }),
        }
      })
      queryClient.setQueriesData<BoardActiveResponse>({ queryKey: boardKeys.active() }, (current) => {
        if (!current) return current
        return {
          ...current,
          data: current.data.map((order) =>
            order.id === updated.id
              ? {
                  ...order,
                  ...(updated.status !== undefined && { status: updated.status }),
                  ...(updated.mechanicId !== undefined && { mechanicId: updated.mechanicId }),
                  ...(updated.bayId !== undefined && { bayId: updated.bayId }),
                  ...(updated.stagingLocationId !== undefined && {
                    stagingLocationId: updated.stagingLocationId,
                  }),
                  ...(updated.updatedAt !== undefined && { updatedAt: updated.updatedAt }),
                }
              : order,
          ),
        }
      })
    },
    onSettled: (_response, _error, { orderId }) => {
      void queryClient.invalidateQueries({ queryKey: boardKeys.active() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      // A pending optimistic task-status patch on this detail settles it itself; a refetch now would overwrite that patch.
      const taskPatchPending = queryClient.isMutating({
        mutationKey: updateWorkshopTaskOptimistic.mutationKey,
        predicate: (mutation) => (mutation.state.variables as UpdateWorkshopTaskVariables).orderId === orderId,
      })
      if (taskPatchPending === 0) {
        void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
      }
    },
  })
}

export type RegistrationIntakeDetail = {
  id: string
  state: string
  appliedCustomerId?: string | null
  appliedVehicleId?: string | null
  failureCode?: string | null
  evidence?: {
    documentKind: string
    warnings: string[]
    fields: Record<
      string,
      {
        raw: string | null
        normalized: string | number | { firstName: string; lastName: string } | null
        uncertainty: number | null
        cycle?: string | null
      }
    >
  }
  matchSnapshot?: {
    cases: string[]
    customers: { id: string; firstName: string; lastName: string }[]
    vehicles: {
      id: string
      vin: string | null
      plate: string | null
      customerId: string | null
    }[]
  }
  appliedWorkshopOrderId?: string | null
}

export const registrationIntakeKeys = {
  detail: (id: string) => [...workshopKeys.all, 'registration-intake', id] as const,
}

async function parseWorkshopApiError(response: Response, fallback: string): Promise<Error> {
  return parseHttpError(response, fallback)
}

export function useCreateRegistrationIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: {
      files: File[]
      sides: ('FRONT' | 'BACK')[]
      idempotencyKey: string
    }) => {
      const body = new FormData()
      for (const side of payload.sides) {
        body.append('sides', side)
      }
      for (const file of payload.files) {
        body.append('files', file)
      }
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes`, {
        method: 'POST',
        headers: { 'Idempotency-Key': payload.idempotencyKey },
        body,
      })
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to upload registration document')
      }
      return response.json() as Promise<RegistrationIntakeDetail>
    },
    onSuccess: (data) => {
      queryClient.setQueryData(registrationIntakeKeys.detail(data.id), data)
    },
  })
}

export function useRegistrationIntake(id: string | null) {
  return useQuery<RegistrationIntakeDetail>({
    queryKey: registrationIntakeKeys.detail(id ?? ''),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/${id}`)
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to load registration intake')
      }
      return response.json()
    },
    enabled: Boolean(id),
  })
}

export function useApplyRegistrationIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { id: string; body: Record<string, unknown> }) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/registration-intakes/${payload.id}/apply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload.body),
        },
      )
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to confirm registration intake')
      }
      return response.json()
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: registrationIntakeKeys.detail(variables.id) })
    },
  })
}

export function useRegistrationIntakeOrder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      ...values
    }: { id: string } & Omit<CreateWorkshopOrderPayload, 'customerId' | 'vehicleId'>) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/${id}/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to create workshop order')
      }
      return response.json() as Promise<{ workshopOrderId: string }>
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orderCursorLists() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      queryClient.setQueryData(
        registrationIntakeKeys.detail(variables.id),
        (prev: RegistrationIntakeDetail | undefined) =>
          prev
            ? { ...prev, appliedWorkshopOrderId: data.workshopOrderId }
            : prev,
      )
      queryClient.invalidateQueries({ queryKey: registrationIntakeKeys.detail(variables.id) })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    },
  })
}

export function useAbortRegistrationIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/${id}/abort`, {
        method: 'POST',
      })
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to abort registration intake')
      }
      return response.json()
    },
    onSuccess: (_data, id) => {
      queryClient.invalidateQueries({ queryKey: registrationIntakeKeys.detail(id) })
    },
  })
}

export function useDeleteRegistrationIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/${id}`, {
        method: 'DELETE',
      })
      if (!response.ok && response.status !== 204) {
        throw await parseWorkshopApiError(response, 'Failed to delete registration intake')
      }
    },
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: registrationIntakeKeys.detail(id) })
    },
  })
}

