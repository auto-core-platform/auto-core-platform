import { useEffect, useMemo } from 'react'
import { useInfiniteQuery, useQuery, useMutation, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import type { InventoryItem, InventoryOtherSiteStock, InventoryResponse, InventorySiteItemStock, InventoryStockByLocation, InventoryTransaction } from './types'
import { throwApiResponseError } from './api-error'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { useCursorList } from './cursor-list'
import { isCursorListApiError, throwCursorListApiError } from './cursor-list-api-error'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import { withScopeContextHeader } from '@/auth/scope-context-client'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { parseHttpError } from '@/lib/error-utils'
import { findRecordInCache, patchRecordInCache } from '@/lib/optimistic-record-patch'

type InventoryApiResponse = {
    data: InventoryItem[]
    meta: {
        total: number
        page: number
        limit?: number
        pageSize?: number
        pageCount?: number
        totalPages?: number
        last_page?: number
    }
}

export type InventoryItemDetail = InventoryItem & {
    cost_price: number
    /** True once stock, reservations, open orders or movements exist (AUT-2554). */
    unit_locked?: boolean
    ean?: string | null
    oem_numbers?: string[]
    /** Absent without `vehicle_stock.cost.read`. */
    cost_summary?: InventoryCostSummary
    /** Absent when nothing from before ACP was taken over for the active site (AUT-4904). */
    movement_summary?: InventoryMovementSummary
}

export type InventoryCostSummary = components['schemas']['InventoryCostSummaryDto']
export type InventoryMovementSummary = components['schemas']['InventoryMovementSummaryDto']

type InventoryCursorFilters = { search?: string; location?: string; brand?: string; includeInactive?: 'true'; belowMin?: 'true' }
type InventoryCursorParams = InventoryCursorFilters & { sortField?: string; sortDirection?: 'asc' | 'desc' }

/** Sorts the API whitelists for cursor paging (ADR-0035); any other sort stays on offset paging. */
const INVENTORY_CURSOR_SORT_FIELDS = new Set(['sku', 'name', 'price'])

export function isInventoryCursorSort(sortField?: string): boolean {
    return !sortField || INVENTORY_CURSOR_SORT_FIELDS.has(sortField)
}

export const inventoryKeys = {
    all: ['inventory'] as const,
    list: (params: { page?: number; pageSize?: number; search?: string; brand?: string; vendorId?: string; notVendorId?: string; location?: string; includeInactive?: 'true'; withSuccessors?: 'true'; sortField?: string; sortDirection?: 'asc' | 'desc' }) => [...inventoryKeys.all, 'list', params] as const,
    cursorList: (params: InventoryCursorParams) => [...inventoryKeys.all, 'cursor-list', params] as const,
    cappedCount: (filters: InventoryCursorFilters) => [...inventoryKeys.all, 'capped-count', filters] as const,
    detail: (itemId: string) => [...inventoryKeys.all, 'detail', itemId] as const,
    salesOrderParts: (orderId: string, search: string) => [...inventoryKeys.all, 'sales-order-parts', orderId, search] as const,
    stockByLocation: (itemId: string) => [...inventoryKeys.all, 'stock-by-location', itemId] as const,
    otherSites: (itemId: string) => [...inventoryKeys.all, 'stock-other-sites', itemId] as const,
    stockAtSite: (siteId: string, itemIds: string[]) => [...inventoryKeys.all, 'stock-at-site', siteId, itemIds] as const,
    lifecycle: (itemId: string) => [...inventoryKeys.all, 'lifecycle', itemId] as const,
    history: (itemId: string) => [...inventoryKeys.all, 'history', itemId] as const,
    adjustmentValuation: (itemId: string, locationId: string) => [...inventoryKeys.all, 'adjustment-valuation', itemId, locationId] as const,
    sku: (sku?: string, itemId?: string) => [...inventoryKeys.all, 'sku', sku ?? '', itemId ?? ''] as const,
}

function normalizeInventoryResponse(payload: InventoryApiResponse): InventoryResponse {
    const pageCount = payload.meta.pageCount ?? payload.meta.totalPages ?? payload.meta.last_page ?? 1
    const limit = payload.meta.pageSize ?? payload.meta.limit ?? 10

    return {
        data: payload.data,
        meta: {
            total: payload.meta.total,
            page: payload.meta.page,
            limit,
            pageCount,
        },
    }
}

/** Part search of a stored order: stock and bins of the order's site, not the active one (AUT-3362). */
export function useSalesOrderParts(orderId: string | undefined, search: string) {
    return useQuery<InventoryResponse>({
        queryKey: inventoryKeys.salesOrderParts(orderId ?? '', search),
        enabled: Boolean(orderId),
        queryFn: async () => {
            const query = search ? `?${new URLSearchParams({ search }).toString()}` : ''
            const response = await fetchWithAuth(`/api/sales-orders/${orderId}/parts${query}`)
            if (!response.ok) throw new Error('Network response was not ok')
            return normalizeInventoryResponse((await response.json()) as InventoryApiResponse)
        },
    })
}

export function useInventory(
    params: {
        page?: number
        pageSize?: number
        search?: string
        brand?: string
        /** Only parts of brands this vendor supports (filtered by the API). */
        vendorId?: string
        /** Only parts of brands this vendor does not support. */
        notVendorId?: string
        location?: string
        /** Also deactivated parts without stock. */
        includeInactive?: 'true'
        /** Only parts below their minimum stock (AUT-3142). */
        belowMin?: 'true'
        /** Adds `successor_item` to superseded parts (AUT-3369). */
        withSuccessors?: 'true'
        sortField?: string
        sortDirection?: 'asc' | 'desc'
    } = {},
    /** `fresh`: read even when cached (page 1 of an offset-latch handoff). `scopeDigest`: the parts list's scope gate. */
    options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string },
) {
    const offsetEpisodeKey = options?.offsetEpisodeKey
    const scopeDigest = options?.scopeDigest
    return useQuery<InventoryResponse>({
        queryKey: scopedOffsetKey(inventoryKeys.list(params), scopeDigest),
        enabled: options?.enabled ?? true,
        ...(options?.fresh ? { staleTime: 0 } : {}),
        queryFn: () => readScopedOffset(scopeDigest, () => readOffsetPage(offsetEpisodeKey, params.page, async () => {
            const searchParams = new URLSearchParams()
            const query = {
                page: params.page,
                pageSize: params.pageSize,
                search: params.search,
                brand: params.brand,
                vendorId: params.vendorId,
                notVendorId: params.notVendorId,
                location: params.location,
                includeInactive: params.includeInactive,
                belowMin: params.belowMin,
                withSuccessors: params.withSuccessors,
                sortField: params.sortField,
                sortDirection: params.sortDirection,
            }
            for (const [key, value] of Object.entries(query)) {
                if (value) searchParams.append(key, String(value))
            }

            const response = await fetchWithAuth(`/api/inventory?${searchParams.toString()}`, withScopeContextHeader())
            if (!response.ok) {
                throw new Error('Network response was not ok')
            }
            const payload = (await response.json()) as InventoryApiResponse
            return normalizeInventoryResponse(payload)
        })),
    })
}

/** Infinite parts list (cap 2,000 rows) with its capped count; idle while the offset list is in charge. */
function inventoryCursorEpisodeKey(params: InventoryCursorParams) {
    return JSON.stringify({
        search: params.search ?? '',
        location: params.location ?? '',
        brand: params.brand ?? '',
        includeInactive: params.includeInactive ?? '',
        belowMin: params.belowMin ?? '',
        sortField: params.sortField ?? '',
        sortDirection: params.sortDirection ?? '',
    })
}

export function useInventoryCursorList(params: InventoryCursorParams, enabled: boolean) {
    const filters = { search: params.search, location: params.location, brand: params.brand, includeInactive: params.includeInactive, belowMin: params.belowMin }
    return useCursorList<InventoryItem>({
        enabled,
        path: '/api/inventory',
        countPath: '/api/inventory/capped-count',
        semanticEpisodeKey: inventoryCursorEpisodeKey(params),
        listKey: inventoryKeys.cursorList(params),
        countKey: inventoryKeys.cappedCount(filters),
        params,
        countParams: filters,
    })
}

async function parseApiError(response: Response, fallback: string): Promise<Error> {
    return parseHttpError(response, fallback)
}

export const INVENTORY_ITEM_DETAIL_STALE_MS = DETAIL_PREFETCH_STALE_MS

export function inventoryItemDetailQueryOptions(itemId: string) {
    return {
        queryKey: inventoryKeys.detail(itemId),
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}`)
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to fetch inventory item')
            }
            return response.json() as Promise<InventoryItemDetail>
        },
        staleTime: INVENTORY_ITEM_DETAIL_STALE_MS,
        gcTime: DETAIL_PREFETCH_GC_MS,
    }
}

export function useInventoryItem(itemId: string) {
    return useQuery<InventoryItemDetail>({
        ...inventoryItemDetailQueryOptions(itemId),
        enabled: !!itemId,
    })
}

function isInvalidHistoryCursor(error: unknown): boolean {
    return isCursorListApiError(error) && error.code === 'LIST_CURSOR_INVALID'
}

type InventoryHistoryPage = {
    data: InventoryTransaction[]
    meta: { nextCursor: string | null; hasNextPage: boolean; limit: number }
}

/** Ledger entries of an item, newest first, loaded page by page (cursor, ADR-0035). */
export function useInventoryHistory(itemId: string, movementId?: string) {
    const query = useInfiniteQuery<
        InventoryHistoryPage,
        Error,
        InfiniteData<InventoryHistoryPage, string | undefined>,
        readonly unknown[],
        string | undefined
    >({
        queryKey: [...inventoryKeys.history(itemId), movementId ?? null],
        initialPageParam: undefined,
        queryFn: async ({ pageParam }) => {
            const params = new URLSearchParams()
            if (pageParam) params.set('cursor', pageParam)
            else if (movementId) params.set('movement', movementId)
            const suffix = params.size > 0 ? `?${params.toString()}` : ''
            const response = await fetchWithAuth(`/api/inventory/${itemId}/history${suffix}`)
            if (!response.ok) {
                return throwCursorListApiError(response, 'Failed to fetch inventory history')
            }
            return response.json() as Promise<InventoryHistoryPage>
        },
        getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
        retry: (failureCount, error) => !isInvalidHistoryCursor(error) && failureCount < 1,
        enabled: !!itemId,
    })
    const queryClient = useQueryClient()
    const cursorInvalid = isInvalidHistoryCursor(query.error)
    // ADR-0035: a rejected cursor restarts the list at page one instead of retrying the same cursor.
    useEffect(() => {
        if (cursorInvalid) void queryClient.resetQueries({ queryKey: inventoryKeys.history(itemId) })
    }, [cursorInvalid, itemId, queryClient])
    const transactions = useMemo(() => {
        if (!query.data) return undefined
        const seen = new Set<string>()
        return query.data.pages
            .flatMap((page) => page.data)
            .filter((tx) => !seen.has(tx.id) && seen.add(tx.id))
    }, [query.data])
    return {
        data: transactions,
        isLoading: query.isLoading,
        error: query.isError && !query.isFetchNextPageError ? query.error : null,
        hasNextPage: query.hasNextPage,
        fetchNextPage: query.fetchNextPage,
        isFetchingNextPage: query.isFetchingNextPage,
        isFetchNextPageError: query.isFetchNextPageError,
    }
}

export function useInventoryStockByLocation(itemId: string) {
    return useQuery<InventoryStockByLocation[]>({
        queryKey: inventoryKeys.stockByLocation(itemId),
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}/stock-by-location`)
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to fetch stock by location')
            }
            return response.json() as Promise<InventoryStockByLocation[]>
        },
        enabled: Boolean(itemId),
    })
}

/** Available stock of the item at the other sites of the same company (display only, never added to the active site). */
export function useInventoryStockOtherSites(itemId: string, enabled = true) {
    return useQuery<InventoryOtherSiteStock[]>({
        queryKey: inventoryKeys.otherSites(itemId),
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}/stock-other-sites`)
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to fetch stock at other sites')
            }
            return response.json() as Promise<InventoryOtherSiteStock[]>
        },
        enabled: enabled && Boolean(itemId),
    })
}

export function useInventoryItemBySku(sku?: string, itemId?: string) {
    return useQuery<InventoryItem | null>({
        queryKey: inventoryKeys.sku(sku, itemId),
        queryFn: async () => {
            if (!sku) return null
            const searchParams = new URLSearchParams()
            searchParams.append('search', sku)
            searchParams.append('pageSize', '10')
            const response = await fetchWithAuth(`/api/inventory?${searchParams.toString()}`, withScopeContextHeader())
            if (!response.ok) {
                throw new Error('Failed to fetch inventory item')
            }
            const payload = normalizeInventoryResponse((await response.json()) as InventoryApiResponse)
            const match = payload.data.find((item) => (itemId ? item.id === itemId : item.sku === sku))
            if (itemId) {
                return match ?? null
            }
            return match ?? payload.data[0] ?? null
        },
        enabled: !!sku,
    })
}

type ListSyncOptions = {
    /** The edit can change sort position or search match (SKU, name, price), so every list holding the row stays flagged. */
    reordersRows?: boolean
}

/** Search or Lagerort filter: a booking can add the item to, or drop it from, such a list. */
function isNarrowedList(queryKey: readonly unknown[]): boolean {
    const params = queryKey.find((part): part is { search?: string; location?: string } => typeof part === 'object' && part !== null)
    return Boolean(params?.search || params?.location)
}

/**
 * Cursor lists never refetch on invalidation (ADR-0035, `staleTime: 'static'`), so a stock booking would leave the row
 * on its old status and location. Reads the item once and patches that row in the cached lists that hold it (field-only).
 * Lists without the row are not touched. A list that was already outdated, is narrowed by search/Lagerort, or (for an
 * item edit) may now sort differently stays flagged "Liste aktualisieren". A failed read keeps the flag everywhere.
 */
async function syncInventoryListRow(queryClient: QueryClient, itemId: string, { reordersRows = false }: ListSyncOptions = {}) {
    const cache = queryClient.getQueryCache()
    const listQueries = () => ['cursor-list', 'list'].flatMap((kind) => cache.findAll({ queryKey: [...inventoryKeys.all, kind] }))
    const alreadyOutdated = new Set(listQueries().filter((q) => q.state.isInvalidated).map((q) => q.queryHash))
    // Not awaited: an active detail refetch started here is shared with the fetchQuery below instead of read twice.
    void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
    try {
        const detail = await queryClient.fetchQuery({ ...inventoryItemDetailQueryOptions(itemId), staleTime: 0 })
        const row: Record<string, unknown> = { ...detail }
        delete row.cost_price
        delete row.cost_summary
        delete row.movement_summary
        for (const query of listQueries()) {
            if (!findRecordInCache(query.state.data, itemId)) continue
            queryClient.setQueryData(query.queryKey, patchRecordInCache(query.state.data, itemId, row))
        }
        for (const query of listQueries()) {
            if (alreadyOutdated.has(query.queryHash) || reordersRows || isNarrowedList(query.queryKey)) {
                void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: 'none' })
            }
        }
    } catch {
        // The row stays as loaded; the list is already flagged outdated by the invalidation above.
    }
}

export function useReceiveInventoryStock(itemId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...inventoryKeys.all, 'receive-stock'],
        mutationFn: async ({ idempotencyKey, ...data }: {
            locationId: string
            quantity: number
            unitCost?: number
            reference?: string
            creditNoteId?: string
            confirmDuplicateDeliveryNote?: boolean
            /** One per opened dialog: the server books it once (AUT-3133). */
            idempotencyKey?: string
        }) => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}/receive`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
                body: JSON.stringify(data),
            })
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to receive stock')
            }
        },
        onSuccess: () => syncInventoryListRow(queryClient, itemId),
    })
}

export type MoveInventoryStockInput = {
    fromLocationId: string
    toLocationId: string
    quantity: number
    setAsDefault: boolean
}

export function useMoveInventoryStock(itemId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...inventoryKeys.all, 'move-stock'],
        mutationFn: async (data: MoveInventoryStockInput) => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}/move`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to move stock')
            }
        },
        onSuccess: () => syncInventoryListRow(queryClient, itemId),
    })
}

export type StockAdjustmentReason =
    | 'INVENTORY_COUNT'
    | 'BREAKAGE'
    | 'SHRINKAGE'
    | 'FOUND'
    | 'BOOKING_ERROR'
    | 'OTHER'

export type StockAdjustmentValueSource = 'AVG' | 'LAST_EK' | 'MANUAL'

export type AdjustmentValuation = {
    quantityOnHand: string
    unitCost: string | null
    valueSource: StockAdjustmentValueSource
    canOverrideValue: boolean
}

export function useAdjustmentValuation(itemId: string, locationId: string, enabled = true) {
    return useQuery<AdjustmentValuation>({
        queryKey: inventoryKeys.adjustmentValuation(itemId, locationId),
        queryFn: async () => {
            const params = new URLSearchParams({ locationId })
            const response = await fetchWithAuth(`/api/inventory/${itemId}/adjustment-valuation?${params.toString()}`)
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to fetch adjustment valuation')
            }
            return response.json()
        },
        enabled: enabled && Boolean(itemId) && Boolean(locationId),
    })
}

export function useAdjustInventoryStock(itemId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...inventoryKeys.all, 'adjust-stock'],
        mutationFn: async (data: {
            locationId: string
            quantity?: number
            countedQuantity?: number
            expectedQuantity?: number
            reason: StockAdjustmentReason
            note?: string
            unitCost?: number
            overrideReason?: string
        }) => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}/adjust`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to adjust stock')
            }
        },
        onSuccess: () => syncInventoryListRow(queryClient, itemId),
    })
}

export function useReverseInventoryTransaction(itemId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...inventoryKeys.all, 'reverse-transaction'],
        mutationFn: async (transactionId: string) => {
            const response = await fetchWithAuth(`/api/inventory/transactions/${transactionId}/reverse`, {
                method: 'POST',
            })
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to reverse transaction')
            }
            return response.json() as Promise<InventoryTransaction>
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: inventoryKeys.history(itemId) })
            return syncInventoryListRow(queryClient, itemId)
        },
    })
}

export function useUpdateInventoryItem(itemId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...inventoryKeys.all, 'update'],
        mutationFn: async (data: {
            sku: string
            name: string
            cost_price: number
            retail_price: number
            unit?: string
            brandId?: number
            /** Omitted keeps the group, null clears it. */
            revenue_group_id?: number | null
            /** Omitted keeps the value, null or an empty list clears it. */
            ean?: string | null
            oem_numbers?: string[]
            superseded_by_id?: string | null
            /** AUT-3142: per active site; null clears the value. */
            min_stock?: number | null
            refill_to?: number | null
            /** AUT-644: null clears the core charge. */
            is_exchange_part?: boolean
            core_charge_net?: number | null
            is_starter_battery?: boolean
            /** Revision the edit is based on; an outdated one is refused with 409. */
            revision?: number
        }) => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) {
                throw await parseApiError(response, 'Failed to update item')
            }
            return response.json()
        },
        onSuccess: () => syncInventoryListRow(queryClient, itemId, { reordersRows: true }),
    })
}

/** Reads the item anew, e.g. after a save was refused as outdated. */
export function useReloadInventoryItem(itemId: string) {
    const queryClient = useQueryClient()
    return async () => {
        const options = inventoryItemDetailQueryOptions(itemId)
        await queryClient.cancelQueries({ queryKey: options.queryKey, exact: true })
        return queryClient.fetchQuery({ ...options, staleTime: 0 })
    }
}

export type CreateInventoryItemInput = {
    /** Create although the same brand has a number that differs only in separators (AUT-3130). */
    confirm_similar_sku?: boolean
    sku: string
    name: string
    cost_price: number
    retail_price: number
    unit?: string
    brandId?: number
    revenue_group_id?: number
    ean?: string
    oem_numbers?: string[]
    superseded_by_id?: string
    /** Minimum stock and refill quantity at the active site (AUT-3142). */
    min_stock?: number
    refill_to?: number
    /** Optional opening stock, booked with the create in one transaction (needs `stock.receive`). */
    initial_stock?: { locationId: string; quantity: number }
}

/** The id of the item that already holds this part number (trimmed, case-insensitive), or null. */
/** A part whose number differs from the looked-up one only in separators (AUT-3130). */
export type SimilarSkuItem = { itemId: string; sku: string; brandId: number | null; unit: string; quantityAvailable: number }

export async function lookupInventorySku(sku: string): Promise<{ itemId: string | null; inactive?: boolean; similar: SimilarSkuItem[] }> {
    const response = await fetchWithAuth(`/api/inventory/sku-lookup/${encodeURIComponent(sku)}`)
    if (!response.ok) throw await parseApiError(response, 'Failed to check SKU')
    const result = (await response.json()) as { exists: boolean; itemId: string | null; inactive?: boolean; similar?: SimilarSkuItem[] }
    return { itemId: result.exists ? result.itemId : null, ...(result.inactive ? { inactive: true } : {}), similar: result.similar ?? [] }
}

export function useCreateInventoryItem() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...inventoryKeys.all, 'create'],
        mutationFn: async (data: CreateInventoryItemInput) => {
            const response = await fetchWithAuth('/api/inventory', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) await throwApiResponseError(response, 'Failed to create inventory item')
            return response.json() as Promise<{ id: string }>
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
        },
    })
}

/** The route takes at most 50 items per call. */
const STOCK_AT_SITE_BATCH = 50

async function fetchStockAtSite(siteId: string, ids: string[]) {
    const searchParams = new URLSearchParams({ siteId, itemIds: ids.join(',') })
    const response = await fetchWithAuth(`/api/inventory/stock-at-site?${searchParams.toString()}`)
    if (!response.ok) {
        throw await parseApiError(response, 'Failed to fetch stock at site')
    }
    return response.json() as Promise<InventorySiteItemStock[]>
}

/** Available stock of items at one site of the tenant (display only; staging/transit excluded): one request per 50 items. */
export function useInventoryStockAtSite(siteId: string, itemIds: string[], enabled = true) {
    const ids = [...new Set(itemIds)].sort()
    return useQuery<InventorySiteItemStock[]>({
        queryKey: inventoryKeys.stockAtSite(siteId, ids),
        queryFn: async () => {
            const batches: Promise<InventorySiteItemStock[]>[] = []
            for (let start = 0; start < ids.length; start += STOCK_AT_SITE_BATCH) {
                batches.push(fetchStockAtSite(siteId, ids.slice(start, start + STOCK_AT_SITE_BATCH)))
            }
            return (await Promise.all(batches)).flat()
        },
        enabled: enabled && Boolean(siteId) && ids.length > 0,
        // Another choice of parts at the same site: the known figures stay right, a new part has none yet (AUT-4741).
        placeholderData: (previous, query) =>
            query?.queryKey.join().startsWith(inventoryKeys.stockAtSite(siteId, []).join()) ? previous : undefined,
    })
}
