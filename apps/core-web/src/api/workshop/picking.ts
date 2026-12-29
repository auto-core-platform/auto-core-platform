import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from '../client'
import { buildDataTableUrl } from '../data-table-query'
import type { components } from '../generated/openapi'
import type { WorkshopPickPartsPayload, WorkshopPickPartsResponse } from '../types'
import { workshopKeys, type PickListWhen } from './keys'
import { WORKSHOP_ORDER_SEARCH_FILTER_FIELDS, type WorkshopOrderResponse } from './orders'
import { WORKSHOP_API, parseErrorResponse, type WorkshopApiError } from './request'

/** AUT-4116: a queue row carries only what the list shows; the pick window loads the order itself. */
export type WorkshopPickListRow = components['schemas']['WorkshopPickListRowDto']

/** AUT-2051: one request per page; the API filters (open pick quantity, site), sorts and pages. */
export function useWorkshopPickList(queryParams?: DataTableQueryParams, when: PickListWhen = 'all') {
  return useQuery<{ data: WorkshopPickListRow[]; meta: WorkshopOrderResponse['meta'] }>({
    queryKey: workshopKeys.pickListPage(queryParams, when),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const url = buildDataTableUrl(`${WORKSHOP_API}/pick-list`, queryParams, {
        searchFallbackFilterFields: WORKSHOP_ORDER_SEARCH_FILTER_FIELDS,
        // Pick progress, estimate approval (waiting) and priority facets: the API filters them.
        exactFilterMap: { pickState: 'pickState', approval: 'approval', priority: 'priority' },
        extraParams: when === 'all' ? undefined : { when },
      })
      const response = await fetchWithAuth(url)
      if (!response.ok) throw new Error('Failed to fetch workshop pick list')
      return response.json()
    },
  })
}

export interface WorkshopStagedBox {
  orderId: string
  orderNumber: string
  toteCode: string
  toteName: string
  mechanicName: string | null
  stagedAt: string | null
  stagedByName: string | null
  overdue: boolean
}

/** AUT-4092: the boxes of the active site that still hold parts. Read again on every visit: an issue empties them. */
export function useWorkshopStagedBoxes(enabled = true) {
  return useQuery<{ data: WorkshopStagedBox[] }>({
    queryKey: workshopKeys.stagedBoxes(),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/pick-staged`)
      if (!response.ok) throw new Error('Failed to fetch staged boxes')
      return response.json()
    },
    enabled,
    refetchOnMount: 'always',
  })
}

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

export interface WorkshopPickAvailabilityLocation {
  id: string
  code: string
  name: string
  parentName: string | null
}

export interface WorkshopPickAvailabilityBin extends WorkshopPickAvailabilityLocation {
  /** Taken from this bin when the pick names none. */
  planned: string
  /** The most the line can take from this bin. */
  available: string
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
  /** Part of `ordered` not ordered yet: requisitioned or on a draft order (AUT-4112). */
  requested: string
  /** Part of `ordered` that "Aus Lager nehmen" can release (not yet received or staged). */
  releasable: string
  /** Sent purchase order carrying the ordered quantity; null while nothing has been sent. */
  purchaseOrder: { id: string; number: string; expectedDeliveryDate?: string | null } | null
  /** Source bin (reservation bin, else bin with most free stock); null without stock. */
  location: WorkshopPickAvailabilityLocation | null
  /** Bins the line can be picked from, suggested ones first (AUT-4086). */
  bins?: WorkshopPickAvailabilityBin[]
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

/** AUT-4097: the article behind a scanned code that no line matches; `part` is null for an unknown code. */
export async function lookupPickScanCode(
  orderId: string,
  code: string,
): Promise<{ part: { name: string; brand: string | null } | null }> {
  const response = await fetchWithAuth(
    `${WORKSHOP_API}/orders/${encodeURIComponent(orderId)}/pick-scan-code?code=${encodeURIComponent(code)}`,
  )
  if (!response.ok) throw await parseErrorResponse(response, 'Failed to look up the scanned code')
  return response.json()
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

async function postPickRequest<T>(
  url: string,
  fallbackMessage: string,
  payload?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  const response = await fetchWithAuth(
    url,
    payload === undefined
      ? { method: 'POST' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload) },
  )
  if (!response.ok) throw await parseErrorResponse(response, fallbackMessage)
  return response.json()
}

function invalidatePickQueries(queryClient: QueryClient, orderId: string) {
  queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
  queryClient.invalidateQueries({ queryKey: workshopKeys.pickAvailability(orderId) })
  queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
}

/** Not `@/lib/id`: this file loads at startup and the import would add a chunk there. Also works over plain HTTP. */
const randomKey = () => crypto.getRandomValues(new Uint32Array(4)).join('-')

/**
 * One idempotency key per booking (AUT-4085): sending the same booking again after a lost answer books nothing.
 * `clear` after a success, so the next booking of the same quantity is a new one.
 */
function useBookingKeys() {
  const keys = useRef(new Map<string, string>())
  return {
    keyFor: (booking: unknown) => {
      const signature = JSON.stringify(booking)
      const key = keys.current.get(signature) ?? randomKey()
      keys.current.set(signature, key)
      return key
    },
    clear: () => keys.current.clear(),
  }
}

export const usePickWorkshopParts = () => {
  const queryClient = useQueryClient()
  const bookingKeys = useBookingKeys()
  return useMutation<WorkshopPickPartsResponse, WorkshopApiError, { orderId: string; payload: WorkshopPickPartsPayload }>({
    // AUT-4083: never paused by React Query; the drawer holds a pick without network itself, visible and cancellable.
    networkMode: 'always',
    mutationFn: ({ orderId, payload }) =>
      postPickRequest(`${WORKSHOP_API}/orders/${orderId}/pick-parts`, i18n.t('workshop:pick.drawer.failed'), payload, {
        'Idempotency-Key': bookingKeys.keyFor([orderId, payload]),
      }),
    onSuccess: (_result, { orderId }) => {
      bookingKeys.clear()
      invalidatePickQueries(queryClient, orderId)
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    },
  })
}
