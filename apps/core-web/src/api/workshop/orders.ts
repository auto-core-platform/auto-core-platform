import { keepPreviousData, useQuery, replaceEqualDeep } from '@tanstack/react-query'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { DETAIL_PREFETCH_GC_MS } from '@/lib/intent-prefetch'
import { MAX_LIST_PAGE_SIZE } from '@/lib/list-page-size'
import { throwApiResponseError } from '../api-error'
import { fetchWithAuth } from '../client'
import { readOffsetPage } from '../cursor-recovery'
import { buildDataTableUrl } from '../data-table-query'
import type { components } from '../generated/openapi'
import { readScopedOffset, scopedOffsetKey } from '../offset-scope-gate'
import type { WorkshopOrder } from '../types'
import { workshopKeys } from './keys'
import { normalizeOrder } from './normalize-order'
import { WORKSHOP_API } from './request'

export type WorkshopOrderResponse = {
  data: WorkshopOrder[]
  meta: {
    total: number
    page: number
    pageSize: number
    pageCount: number
  }
}

/** Old links and saved views put the search into these filters; the offset and the cursor list read them alike. */
export const WORKSHOP_ORDER_SEARCH_FILTER_FIELDS = ['order_number', 'id', 'customer.first_name', 'customer.last_name', 'vehicle.make', 'vehicle.model', 'vehicle.plate']

export function useWorkshopOrders(
  queryParams?: DataTableQueryParams,
  /** Order list only: offset fallback under the scope gate (`scopeDigest`) and the offset-latch handoff (ADR-0038). */
  options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string; exactFilterMap?: Record<string, string>; gcTime?: number },
) {
  const scopeDigest = options?.scopeDigest
  return useQuery<WorkshopOrderResponse>({
    queryKey: scopedOffsetKey(workshopKeys.ordersPage(queryParams), scopeDigest),
    enabled: options?.enabled ?? true,
    ...(options?.fresh ? { staleTime: 0 } : {}),
    placeholderData: keepPreviousData,
    ...(options?.gcTime ? { gcTime: options.gcTime } : {}),
    queryFn: () => readScopedOffset(scopeDigest, () => readOffsetPage(options?.offsetEpisodeKey, queryParams?.page, () =>
      fetchWorkshopOrdersPage(queryParams, options?.exactFilterMap),
    )),
  })
}

/** AUT-4623: the payer a new order for this vehicle and customer would get. */
export function usePayerProposal(vehicleId: string, customerId: string) {
  return useQuery({
    queryKey: workshopKeys.payerProposal(vehicleId, customerId),
    enabled: Boolean(vehicleId && customerId),
    // The payer of a car changes on other screens too.
    staleTime: 0,
    queryFn: async (): Promise<components['schemas']['PayerProposalResponseDto']> => {
      const params = new URLSearchParams({ vehicleId, customerId })
      const response = await fetchWithAuth(`${WORKSHOP_API}/payer-proposal?${params}`)
      if (!response.ok) await throwApiResponseError(response, 'Failed to load the payer')
      return response.json()
    },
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
    structuralSharing: (previous: unknown, next: unknown) =>
      replaceEqualDeep(previous, keepOrderCustomFields(previous, next)),
  }
}

/**
 * AUT-4284: only some order answers carry the custom fields. One without them (a task or line change) must not
 * blank the shown values; the order read itself always has them while the tenant uses custom fields.
 */
function keepOrderCustomFields(previous: unknown, next: unknown) {
  const shown = (previous as WorkshopOrder | undefined)?.custom_fields
  const answer = next as WorkshopOrder | undefined
  return shown && answer && answer.custom_fields === undefined ? { ...answer, custom_fields: shown } : next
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

export type VehicleOpenOrder = components['schemas']['VehicleOpenOrderDto']

/** AUT-4029: open and completed, not invoiced orders of a vehicle; read again each time the intake picks it. */
export function useVehicleOpenOrders(vehicleId: string) {
  return useQuery<{ orders: VehicleOpenOrder[] }>({
    queryKey: workshopKeys.vehicleOpenOrders(vehicleId),
    enabled: !!vehicleId,
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/vehicle-open?vehicleId=${encodeURIComponent(vehicleId)}`)
      if (!response.ok) throw new Error('Failed to fetch open orders of the vehicle')
      return response.json()
    },
  })
}
