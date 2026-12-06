import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { InventoryItem, InventoryResponse, InventoryTransaction } from './types'
import { throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import { useCursorList } from './cursor-list'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import { withScopeContextHeader } from '@/auth/scope-context-client'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { parseHttpError } from '@/lib/error-utils'
import { patchRecordInCache } from '@/lib/optimistic-record-patch'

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
}

type InventoryCursorFilters = { search?: string; location?: string }
type InventoryCursorParams = InventoryCursorFilters & { sortField?: string; sortDirection?: 'asc' | 'desc' }

/** Sorts the API whitelists for cursor paging (ADR-0035); any other sort stays on offset paging. */
const INVENTORY_CURSOR_SORT_FIELDS = new Set(['sku', 'name', 'price'])

export function isInventoryCursorSort(sortField?: string): boolean {
    return !sortField || INVENTORY_CURSOR_SORT_FIELDS.has(sortField)
}

export const inventoryKeys = {
    all: ['inventory'] as const,
    list: (params: { page?: number; pageSize?: number; search?: string; brand?: string; location?: string; sortField?: string; sortDirection?: 'asc' | 'desc' }) => [...inventoryKeys.all, 'list', params] as const,
    cursorList: (params: InventoryCursorParams) => [...inventoryKeys.all, 'cursor-list', params] as const,
    cappedCount: (filters: InventoryCursorFilters) => [...inventoryKeys.all, 'capped-count', filters] as const,
    detail: (itemId: string) => [...inventoryKeys.all, 'detail', itemId] as const,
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

export function useInventory(
    params: {
        page?: number
        pageSize?: number
        search?: string
        brand?: string
        location?: string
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
                location: params.location,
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
        sortField: params.sortField ?? '',
        sortDirection: params.sortDirection ?? '',
    })
}

export function useInventoryCursorList(params: InventoryCursorParams, enabled: boolean) {
    const filters = { search: params.search, location: params.location }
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

export function useInventoryHistory(itemId: string) {
    return useQuery<InventoryTransaction[]>({
        queryKey: inventoryKeys.history(itemId),
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}/history`)
            if (!response.ok) {
                throw new Error('Failed to fetch inventory history')
            }
            return response.json()
        },
        enabled: !!itemId,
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

/**
 * Cursor lists never refetch on invalidation (ADR-0035, `staleTime: 'static'`), so a stock booking would leave the row
 * on its old status and location. Reads the item once and patches that row in every cached list (field-only, no
 * membership change). A failed read leaves the invalidation marker, i.e. "Liste aktualisieren".
 */
async function syncInventoryListRow(queryClient: QueryClient, itemId: string) {
    // Not awaited: an active detail refetch started here is shared with the fetchQuery below instead of read twice.
    void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
    try {
        const detail = await queryClient.fetchQuery({ ...inventoryItemDetailQueryOptions(itemId), staleTime: 0 })
        const row: Record<string, unknown> = { ...detail }
        delete row.cost_price
        for (const kind of ['cursor-list', 'list'] as const) {
            queryClient.setQueriesData(
                { queryKey: [...inventoryKeys.all, kind] },
                (cache: unknown) => patchRecordInCache(cache, itemId, row),
            )
        }
    } catch {
        // The row stays as loaded; the list is already flagged outdated by the invalidation above.
    }
}

export function useReceiveInventoryStock(itemId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...inventoryKeys.all, 'receive-stock'],
        mutationFn: async (data: { locationId: string; quantity: number }) => {
            const response = await fetchWithAuth(`/api/inventory/${itemId}/receive`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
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
            quantity: number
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
            brandId?: number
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
        onSuccess: () => syncInventoryListRow(queryClient, itemId),
    })
}

export type CreateInventoryItemInput = {
    sku: string
    name: string
    cost_price: number
    retail_price: number
    brandId?: number
    revenue_group_id?: number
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
