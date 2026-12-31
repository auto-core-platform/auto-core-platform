import type { components } from './generated/openapi'
import { keepPreviousData, useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { SalesOrder } from './types'
import { fetchWithAuth } from './client'
import { counterPartKeys } from './counter-part-keys'
import { inventoryKeys } from './inventory'
import type { StorageLocation } from './locations'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { invoiceKeys } from './sales'
import { throwIfSalesResponseNotOk } from './sales-api-errors'
import { refreshAfterOrderCancel } from './receivables-refresh'
import type { Invoice } from './types'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { buildDataTableUrl } from './data-table-query'
import type { CursorListQueryParams } from './cursor-list'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import { patchRecordInCache } from '@/lib/optimistic-record-patch'

export const salesOrderKeys = {
    all: ['sales-orders'] as const,
    lists: () => [...salesOrderKeys.all, 'list'] as const,
    list: (queryParams?: DataTableQueryParams) => [...salesOrderKeys.lists(), queryParams] as const,
    /** Cursor chain, separate from the offset list so a page refresh never restarts the other mode. */
    cursorLists: () => [...salesOrderKeys.all, 'cursor'] as const,
    cursorList: (params: CursorListQueryParams) => [...salesOrderKeys.cursorLists(), params] as const,
    cappedCounts: () => [...salesOrderKeys.all, 'capped-count'] as const,
    cappedCount: (filters: CursorListQueryParams) => [...salesOrderKeys.cappedCounts(), filters] as const,
    detail: (id: string) => [...salesOrderKeys.all, 'detail', id] as const,
    deliveryReturnBins: (id: string) => [...salesOrderKeys.detail(id), 'return-bins'] as const,
}

type SalesOrderListResponse = {
    data: SalesOrder[]
    meta: {
        total: number
        page: number
        pageSize: number
        pageCount: number
    }
}

export type WalkInSale = components['schemas']['WalkInSaleResponseDto']

type SalesOrderMutationPayload = Record<string, unknown>

const SALES_ORDER_LIST_URL = {
    sortFieldMap: { customer: 'customer.last_name' },
    searchFallbackFilterFields: ['order_number'],
    exactFilterMap: { status: 'status' },
}

export function useSalesOrders(
    queryParams?: DataTableQueryParams,
    /** Offset fallback under the scope gate. Cursor mode leaves this idle. */
    options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string },
) {
    const scopeDigest = options?.scopeDigest
    return useQuery<SalesOrderListResponse>({
        queryKey: scopedOffsetKey(salesOrderKeys.list(queryParams), scopeDigest),
        enabled: options?.enabled ?? true,
        ...(options?.fresh ? { staleTime: 0 } : {}),
        placeholderData: keepPreviousData,
        queryFn: () => readScopedOffset(scopeDigest, () => readOffsetPage(options?.offsetEpisodeKey, queryParams?.page, async () => {
            const response = await fetchWithAuth(buildDataTableUrl('/api/sales-orders', queryParams, SALES_ORDER_LIST_URL))
            if (!response.ok) throw new Error('Failed to fetch sales orders')
            return response.json()
        })),
    })
}

export function salesOrderDetailQueryOptions(id: string) {
    return {
        queryKey: salesOrderKeys.detail(id),
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/sales-orders/${id}`)
            await throwIfSalesResponseNotOk(response, i18n.t('sales:orders.detail.loadFailed'))
            return response.json() as Promise<SalesOrder>
        },
        staleTime: DETAIL_PREFETCH_STALE_MS,
        gcTime: DETAIL_PREFETCH_GC_MS,
        // Without a network the request fails and the page says so, instead of waiting paused.
        // Set here, not on the page: the page joins a prefetch of the list that is still running.
        networkMode: 'always' as const,
    }
}

/** How often the open detail page asks for changes of other people. */
const LIVE_REFETCH_MS = 10_000

/** A refetch without data shows the loading picture again, so a failed first load waits for "try again". */
function liveRefetchInterval(query: { state: { data: unknown; status: string } }): number | false {
    return query.state.data === undefined && query.state.status === 'error' ? false : LIVE_REFETCH_MS
}

export function useSalesOrder(id: string, options?: { live?: boolean }) {
    return useQuery<SalesOrder>({
        ...salesOrderDetailQueryOptions(id),
        enabled: !!id,
        refetchOnReconnect: true,
        ...(options?.live ? { staleTime: 0, refetchInterval: liveRefetchInterval } : {}),
    })
}

/**
 * A changed order moves what is short, ready, or waits for a decision at the counter, and what stock is still free
 * (a confirmed order reserves it).
 */
function refreshCounterParts(queryClient: QueryClient) {
    void queryClient.invalidateQueries({ queryKey: counterPartKeys.all })
    void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
}

/** AUT-3368: the walk-in customer of the tenant and the gross limit at the active site. */
export function useWalkInSale() {
    return useMutation({
        mutationKey: [...salesOrderKeys.all, 'walk-in'],
        mutationFn: async () => {
            const response = await fetchWithAuth('/api/sales-orders/walk-in-customer', { method: 'POST' })
            await throwIfSalesResponseNotOk(response, i18n.t('common:documentSave.error'))
            return response.json() as Promise<WalkInSale>
        },
    })
}

export function useCreateSalesOrder() {
    const queryClient = useQueryClient()
    
    return useMutation({
        mutationFn: async (order: SalesOrderMutationPayload & { signal?: AbortSignal; idempotencyKey?: string }) => {
            const { signal, idempotencyKey, ...payload } = order
            const response = await fetchWithAuth('/api/sales-orders', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
                },
                body: JSON.stringify(payload),
                signal,
            })
            if (!response.ok) await throwHttpError(response, i18n.t('common:documentSave.error'))
            return response.json() as Promise<SalesOrder>
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: salesOrderKeys.all })
            refreshCounterParts(queryClient)
        },
    })
}

/** A list row asks before the invoice from its own lines, so they must be the saved ones (AUT-3378). */
function writeSavedLinesToCursorLists(queryClient: QueryClient, saved: SalesOrder) {
    if (!saved.items) return
    const patch = { items: saved.items, total_amount: saved.total_amount }
    for (const query of queryClient.getQueryCache().findAll({ queryKey: salesOrderKeys.cursorLists() })) {
        queryClient.setQueryData(query.queryKey, (cache: unknown) => patchRecordInCache(cache, saved.id, patch))
    }
}

/** The update answer holds the lines without part and picks; those stay as the cached order has them. */
export function withSavedLines(old: SalesOrder | undefined, saved: SalesOrder): SalesOrder | undefined {
    if (!old || !saved.items) return old
    const known = new Map(old.items.map((item) => [item.id, item]))
    return {
        ...old,
        items: saved.items.map((item) => {
            const before = known.get(item.id)
            // The answer to a save knows only the cost price of the part; its number and unit stay.
            const part = before?.catalog_item && item.catalog_item ? { catalog_item: { ...before.catalog_item, ...item.catalog_item } } : {}
            return { ...before, ...item, ...part }
        }),
    }
}

export function useUpdateSalesOrder() {
    const queryClient = useQueryClient()
    
    return useMutation({
        mutationFn: async ({
            id,
            data,
            signal,
        }: {
            id: string
            data: SalesOrderMutationPayload
            signal?: AbortSignal
        }) => {
            const response = await fetchWithAuth(`/api/sales-orders/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
                signal,
            })
            await throwIfSalesResponseNotOk(response, 'Failed to update sales order')
            return response.json() as Promise<SalesOrder>
        },
        onSuccess: (data) => {
            // The saved lines and their price flags count at once, not only after the refetch below.
            queryClient.setQueryData<SalesOrder>(salesOrderKeys.detail(data.id), (old) => withSavedLines(old, data))
            // Before the invalidation: that one then flags the lists outdated, a filter or sort may have changed.
            writeSavedLinesToCursorLists(queryClient, data)
            queryClient.invalidateQueries({ queryKey: salesOrderKeys.all })
            queryClient.invalidateQueries({ queryKey: salesOrderKeys.detail(data.id) })
            refreshCounterParts(queryClient)
        },
    })
}

type CursorParams = { search?: string; status?: string }

/** Key shape: `[...all, 'cursor' | 'capped-count', params, scopeDigest?]`. */
const keyParams = (queryKey: readonly unknown[]): CursorParams => (queryKey[2] ?? {}) as CursorParams

type CursorCache = { pages?: Array<{ data: Array<{ id: string }> }> } | undefined

/**
 * Cursor lists never refetch on invalidation (ADR-0035, `staleTime: 'static'`), so a mutation must write its result
 * into the cached rows itself. The offset lists refetch normally.
 * Returns the filters (search/status) of the lists that held the row.
 */
function removeSalesOrderFromCursorLists(queryClient: QueryClient, orderId: string): CursorParams[] {
    const touched: CursorParams[] = []
    for (const query of queryClient.getQueryCache().findAll({ queryKey: salesOrderKeys.cursorLists() })) {
        const cache = query.state.data as CursorCache
        if (!cache?.pages?.some((page) => page.data.some((row) => row.id === orderId))) continue
        touched.push(keyParams(query.queryKey))
        queryClient.setQueryData(query.queryKey, {
            ...cache,
            pages: cache.pages.map((page) => ({ ...page, data: page.data.filter((row) => row.id !== orderId) })),
        })
    }
    return touched
}

/** An exact count drops by one where the row was listed; a capped count or an unknown membership stays flagged outdated. */
function syncCappedCountsAfterDelete(queryClient: QueryClient, removedFrom: CursorParams[]) {
    for (const query of queryClient.getQueryCache().findAll({ queryKey: salesOrderKeys.cappedCounts() })) {
        const filters = keyParams(query.queryKey)
        const data = query.state.data as { count: number; isCapped: boolean } | undefined
        const listed = removedFrom.some((params) => (params.search ?? '') === (filters.search ?? '') && (params.status ?? '') === (filters.status ?? ''))
        if (data && !data.isCapped && listed) {
            queryClient.setQueryData(query.queryKey, { ...data, count: Math.max(0, data.count - 1) })
        } else {
            void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: 'none' })
        }
    }
}

/** Reads the order once and shows its new status in every cached list row; a failed read flags the lists outdated. */
async function syncSalesOrderListStatus(queryClient: QueryClient, orderId: string) {
    try {
        const order = await queryClient.fetchQuery({ ...salesOrderDetailQueryOptions(orderId), staleTime: 0 })
        for (const query of queryClient.getQueryCache().findAll({ queryKey: salesOrderKeys.cursorLists() })) {
            queryClient.setQueryData(query.queryKey, (cache: unknown) => patchRecordInCache(cache, orderId, { status: order.status }))
            // A status filter may no longer match the row: keep that list flagged "Liste aktualisieren".
            if (keyParams(query.queryKey).status) {
                void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: 'none' })
            }
        }
        void queryClient.invalidateQueries({ queryKey: salesOrderKeys.lists() })
    } catch {
        void queryClient.invalidateQueries({ queryKey: salesOrderKeys.all })
    }
}

export const ADVANCE_STATUS_MUTATION_KEY = [...salesOrderKeys.all, 'advance-status'] as const

export function useAdvanceSalesOrderStatus() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: ADVANCE_STATUS_MUTATION_KEY,
        mutationFn: async ({ orderId, status, creditLimitReason }: { orderId: string; status: SalesOrder['status']; creditLimitReason?: string }) => {
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status, creditLimitReason }),
            })
            await throwIfSalesResponseNotOk(response, 'Failed to change sales order status')
            return orderId
        },
        onSuccess: (orderId) => {
            // Cursor lists never refetch (ADR-0035): write the new status into their rows.
            void syncSalesOrderListStatus(queryClient, orderId)
            refreshCounterParts(queryClient)
        },
    })
}

/** `partial` bills only what is in stock and moves the rest to a follow-up order (AUT-3373). */
export type CreateInvoiceFromOrderRequest = string | { orderId: string; creditLimitReason?: string; partial?: boolean }

export function useCreateInvoiceFromOrder() {
    const queryClient = useQueryClient()
    
    return useMutation({
        mutationKey: [...invoiceKeys.all, 'create-from-order'],
        // AUT-4520: the object form repeats a create that was refused above the credit limit, with the reason.
        mutationFn: async (request: CreateInvoiceFromOrderRequest) => {
            const { orderId, creditLimitReason, partial } = typeof request === 'string' ? { orderId: request } : request
            const route = partial ? 'create-partial-invoice' : 'create-invoice'
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}/${route}`, {
                method: 'POST',
                ...(creditLimitReason
                    ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ creditLimitReason }) }
                    : {}),
            })
            await throwIfSalesResponseNotOk(response, 'Failed to create invoice from order')
            return response.json() as Promise<Invoice>
        },
        onSuccess: (_invoice, request) => {
            const orderId = typeof request === 'string' ? request : request.orderId
            // AUT-3373: a split changes the total and adds an order; patching the one row is not enough.
            if (typeof request !== 'string' && request.partial) {
                void queryClient.invalidateQueries({ queryKey: salesOrderKeys.all })
            }
            queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
            refreshCounterParts(queryClient)
            // Not awaited: the invoice confirmation must not wait for the extra status read.
            void syncSalesOrderListStatus(queryClient, orderId)
        },
    })
}

export function useReleaseSalesOrderPicks() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: [...salesOrderKeys.all, 'release-picks'],
        mutationFn: async ({ orderId, itemId }: { orderId: string; itemId?: string }) => {
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}/release-picks`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(itemId ? { item_id: itemId } : {}),
            })
            await throwIfSalesResponseNotOk(response, 'Failed to reset picking')
            return orderId
        },
        onSuccess: (orderId) => {
            queryClient.invalidateQueries({ queryKey: salesOrderKeys.detail(orderId) })
            queryClient.invalidateQueries({ queryKey: salesOrderKeys.lists() })
            refreshCounterParts(queryClient)
        },
    })
}

export const PICK_SALES_ORDER_MUTATION_KEY = [...salesOrderKeys.all, 'pick']

/** "Bereitgelegt": one line, or every article line without `itemId`. */
export function usePickSalesOrder() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: PICK_SALES_ORDER_MUTATION_KEY,
        mutationFn: async ({ orderId, itemId }: { orderId: string; itemId?: string }) => {
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}/picks`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(itemId ? { item_id: itemId } : {}),
            })
            await throwIfSalesResponseNotOk(response, 'Failed to pick')
            return orderId
        },
        onSuccess: (orderId) => {
            queryClient.invalidateQueries({ queryKey: salesOrderKeys.detail(orderId) })
            queryClient.invalidateQueries({ queryKey: salesOrderKeys.lists() })
            refreshCounterParts(queryClient)
        },
    })
}

export function useCancelSalesOrder() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: [...salesOrderKeys.all, 'cancel'],
        mutationFn: async ({ orderId, ...input }: { orderId: string } & components['schemas']['CancelSalesOrderDto']) => {
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(input),
            })
            await throwIfSalesResponseNotOk(response, 'Failed to cancel sales order')
        },
        onSuccess: () => refreshAfterOrderCancel(queryClient),
        // Also after a refusal: the order may have been invoiced or cancelled meanwhile.
        // Cursor lists never refetch (ADR-0035): write the new status into their rows.
        onSettled: (_data, _error, { orderId }) => {
            void syncSalesOrderListStatus(queryClient, orderId)
            refreshCounterParts(queryClient)
        },
    })
}

export type HandOverRequest = { orderId: string; idempotencyKey: string } & components['schemas']['HandOverSalesOrderDto']

/** AUT-4530: delivery note and stock booking of a counter order; the invoice follows monthly. */
export function useHandOverSalesOrder() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: [...salesOrderKeys.all, 'hand-over'],
        mutationFn: async ({ orderId, idempotencyKey, ...input }: HandOverRequest) => {
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}/hand-over`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
                body: JSON.stringify(input),
            })
            await throwIfSalesResponseNotOk(response, 'Failed to hand over sales order')
            return response.json() as Promise<components['schemas']['SalesDeliveryResponseDto']>
        },
        // Also after a refusal: the order may have been changed, invoiced or handed over meanwhile.
        onSettled: (delivery, _error, { orderId, only_in_stock: split }) => {
            void syncSalesOrderListStatus(queryClient, orderId).then(() => {
                // A split changes the total and adds an order. After the sync, because writing the row clears the outdated mark.
                if (delivery && split) void queryClient.invalidateQueries({ queryKey: salesOrderKeys.all })
            })
            void queryClient.invalidateQueries({ queryKey: invoiceKeys.billableOrders() })
            refreshCounterParts(queryClient)
        },
    })
}

/** The bins at the site of the delivery, which need not be the active site; with their parents for the grouping. */
export function useDeliveryReturnBins(orderId: string, options: { enabled: boolean }) {
    return useQuery<StorageLocation[]>({
        queryKey: salesOrderKeys.deliveryReturnBins(orderId),
        enabled: options.enabled,
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}/delivery/return-bins`)
            await throwIfSalesResponseNotOk(response, 'Failed to load the bins for a return')
            return response.json()
        },
    })
}

type ReturnDeliveryRequest = { orderId: string; idempotencyKey: string } & components['schemas']['ReturnSalesDeliveryDto']

/** AUT-4534: goods of one delivery line come back before the invoice. */
export function useReturnSalesDelivery() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: [...salesOrderKeys.all, 'return-delivery'],
        mutationFn: async ({ orderId, idempotencyKey, ...input }: ReturnDeliveryRequest) => {
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}/delivery/returns`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
                body: JSON.stringify(input),
            })
            await throwIfSalesResponseNotOk(response, 'Failed to return goods of a delivery')
            return response.json() as Promise<components['schemas']['SalesDeliveryDetailDto']>
        },
        // Also after a refusal or a lost answer: the return may be booked, by this request or by somebody else.
        onSettled: (_delivery, _error, { orderId }) => {
            void syncSalesOrderListStatus(queryClient, orderId)
            void queryClient.invalidateQueries({ queryKey: invoiceKeys.billableOrders() })
            refreshCounterParts(queryClient)
        },
    })
}

export function useDeleteSalesOrder() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: [...salesOrderKeys.all, 'delete'],
        mutationFn: async (id: string) => {
            const response = await fetchWithAuth(`/api/sales-orders/${id}`, {
                method: 'DELETE',
            })
            await throwIfSalesResponseNotOk(response, 'Failed to delete sales order')
            return id
        },
        onSuccess: (id) => {
            syncCappedCountsAfterDelete(queryClient, removeSalesOrderFromCursorLists(queryClient, id))
            queryClient.removeQueries({ queryKey: salesOrderKeys.detail(id) })
            refreshCounterParts(queryClient)
            queryClient.invalidateQueries({ queryKey: salesOrderKeys.lists() })
        },
    })
}
