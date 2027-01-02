import { hashKey, keepPreviousData, type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { 
    UnbilledReceiptItem, 
    CreatePurchaseInvoiceDto,
    UpdatePurchaseInvoiceDto, 
    PurchaseInvoice, 
    PurchaseInvoiceStatus,
    RecordPurchaseInvoicePaymentDto,
} from './types'
import type { components } from './generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { fetchWithAuth } from './client'
import type { CursorListQueryParams } from './cursor-list'
import type { PurchaseInvoiceDocumentFilter, PurchaseInvoiceDueFilter } from './purchase-invoice-filters'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'

export type DifferenceChoice = components['schemas']['PurchaseInvoiceDifferenceChoiceDto']

export const purchaseInvoiceKeys = {
    all: ['purchase-invoices'] as const,
    lists: () => [...purchaseInvoiceKeys.all, 'list'] as const,
    list: (params: PurchaseInvoicesParams = {}) => [...purchaseInvoiceKeys.lists(), params] as const,
    /** Cursor chain, separate from the offset list so a page refresh never restarts the other mode. */
    cursorLists: () => [...purchaseInvoiceKeys.all, 'cursor'] as const,
    cursorList: (params: CursorListQueryParams) => [...purchaseInvoiceKeys.cursorLists(), params] as const,
    cappedCounts: () => [...purchaseInvoiceKeys.all, 'capped-count'] as const,
    cappedCount: (filters: CursorListQueryParams) => [...purchaseInvoiceKeys.cappedCounts(), filters] as const,
    summary: (filters: CursorListQueryParams) => [...purchaseInvoiceKeys.all, 'summary', filters] as const,
    /** Which bill is being checked first, what else is known about it last: the hint keeps its result by the first part. */
    duplicateCheck: (bill: string, details: string) => [...purchaseInvoiceKeys.all, 'duplicate-check', bill, details] as const,
    taxPolicy: () => [...purchaseInvoiceKeys.all, 'tax-policy'] as const,
    detail: (id: string) => [...purchaseInvoiceKeys.all, 'detail', id] as const,
    unbilledAll: () => [...purchaseInvoiceKeys.all, 'unbilled'] as const,
    unbilled: (vendorId?: string, invoiceId?: string, scope: UnbilledScope = {}) =>
        [...purchaseInvoiceKeys.unbilledAll(), vendorId, invoiceId, scope.legalEntityId, scope.purchaseOrderId] as const,
}

/** AUT-4592: which company's receipts are asked for, when there is no saved bill. */
export interface UnbilledScope {
    legalEntityId?: string
    purchaseOrderId?: string
}

export function useUnbilledReceipts(vendorId: string | undefined, invoiceId?: string, scope: UnbilledScope = {}) {
    return useQuery<UnbilledReceiptItem[]>({
        queryKey: purchaseInvoiceKeys.unbilled(vendorId, invoiceId, scope),
        queryFn: async () => {
            if (!vendorId) return []
            const searchParams = new URLSearchParams()
            if (invoiceId) searchParams.append('invoiceId', invoiceId)
            if (scope.legalEntityId) searchParams.append('legalEntityId', scope.legalEntityId)
            if (scope.purchaseOrderId) searchParams.append('purchaseOrderId', scope.purchaseOrderId)
            const queryString = searchParams.toString()
            const url = `/api/vendors/${vendorId}/unbilled-receipts${queryString ? `?${queryString}` : ''}`
            
            const response = await fetchWithAuth(url)
            if (!response.ok) throw new Error('Failed to fetch unbilled receipts')
            return response.json()
        },
        enabled: !!vendorId,
    })
}

export interface PurchaseInvoicesParams {
    vendorId?: string
    status?: PurchaseInvoiceStatus
    due?: PurchaseInvoiceDueFilter
    document?: PurchaseInvoiceDocumentFilter
    hold?: 'active'
    search?: string
    page?: number
    pageSize?: number
    sortBy?: string
    order?: 'asc' | 'desc'
}

export interface PurchaseInvoicesResponse {
    data: PurchaseInvoice[]
    meta: {
        total: number
        page: number
        pageSize: number
        pageCount: number
    }
}

/** One offset page of the incoming bill list. */
export async function fetchPurchaseInvoicesPage(params: PurchaseInvoicesParams): Promise<PurchaseInvoicesResponse> {
    const searchParams = new URLSearchParams()
    for (const key of ['vendorId', 'status', 'due', 'document', 'hold', 'search'] as const) {
        const value = params[key]
        if (value) searchParams.append(key, value)
    }
    if (params.page) searchParams.append('page', params.page.toString())
    if (params.pageSize) searchParams.append('pageSize', params.pageSize.toString())
    if (params.sortBy) searchParams.append('sortBy', params.sortBy)
    if (params.order) searchParams.append('order', params.order)

    const response = await fetchWithAuth(`/api/purchase-invoices?${searchParams.toString()}`)
    if (!response.ok) throw new Error('Failed to fetch purchase invoices')
    const data = await response.json()

    // Handle both paginated {data, meta} and legacy bare array responses for backward compatibility
    if (Array.isArray(data)) {
        return {
            data,
            meta: {
                total: data.length,
                page: 1,
                pageSize: data.length,
                pageCount: 1,
            },
        };
    }
    return data;
}

export function usePurchaseInvoices(
    params: PurchaseInvoicesParams = {},
    /** Offset fallback under the scope gate. Cursor mode leaves this idle. */
    options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string },
) {
    const scopeDigest = options?.scopeDigest
    return useQuery<PurchaseInvoicesResponse>({
        queryKey: scopedOffsetKey(purchaseInvoiceKeys.list(params), scopeDigest),
        enabled: options?.enabled ?? true,
        ...(options?.fresh ? { staleTime: 0 } : {}),
        placeholderData: keepPreviousData,
        queryFn: () => readScopedOffset(scopeDigest, () => readOffsetPage(options?.offsetEpisodeKey, params.page, () => fetchPurchaseInvoicesPage(params))),
    })
}

export function purchaseInvoiceDetailQueryOptions(id: string) {
    return {
        queryKey: purchaseInvoiceKeys.detail(id),
        queryFn: async (): Promise<PurchaseInvoice> => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}`)
            if (!response.ok) throw new Error('Failed to fetch purchase invoice')
            return response.json()
        },
        staleTime: DETAIL_PREFETCH_STALE_MS,
        gcTime: DETAIL_PREFETCH_GC_MS,
    }
}

export function usePurchaseInvoice(id: string) {
    return useQuery<PurchaseInvoice>({ ...purchaseInvoiceDetailQueryOptions(id), enabled: !!id })
}

async function patchInvoiceJson(path: string, body: unknown, failedMessage: string) {
    const response = await fetchWithAuth(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
    if (!response.ok) await throwHttpError(response, failedMessage)
    return response.json() as Promise<PurchaseInvoice>
}

function invoiceMutationOptions<TVariables>(
    queryClient: QueryClient,
    run: (variables: TVariables) => Promise<PurchaseInvoice>,
) {
    return {
        mutationFn: run,
        onSuccess: (data: PurchaseInvoice) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(data.id) })
        },
    }
}

export function useCreatePurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'create'],
        mutationFn: async (payload: CreatePurchaseInvoiceDto) => {
            const response = await fetchWithAuth('/api/purchase-invoices', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            })
            if (!response.ok) return throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.createFailed'))
            return response.json() as Promise<PurchaseInvoice>
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
        },
    })
}

export function useUpdatePurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'update'],
        mutationFn: async ({ id, payload, signal }: { id: string, payload: UpdatePurchaseInvoiceDto, signal?: AbortSignal }) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal,
            })
            if (!response.ok) return throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.updateFailed'))
            return response.json() as Promise<PurchaseInvoice>
        },
        onSuccess: (data) => {
            // A save on leave ends with no view of the bill. A form copies the cached bill once, so the old
            // one must not be shown again; the PATCH answer lacks vendor and payments and cannot replace it.
            queryClient.removeQueries({ queryKey: purchaseInvoiceKeys.detail(data.id), type: 'inactive' })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(data.id) })
        },
    })
}

/** AUT-2882: sets the legal entity of a bill, also after posting. */
export function useAssignPurchaseInvoiceLegalEntity() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'assign-legal-entity'],
        mutationFn: async ({ id, legalEntityId }: { id: string, legalEntityId: string }) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/legal-entity`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ legalEntityId }),
            })
            if (!response.ok) return throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.assignLegalEntityFailed'))
            return response.json() as Promise<PurchaseInvoice>
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(data.id) })
        },
    })
}

export function usePostPurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'post'],
        ...invoiceMutationOptions(queryClient,
        ({ id, ...body }: { id: string; acknowledgeTotalDifference: boolean; roundToDocumentTotal?: boolean; totalDifferenceReason?: string; differences?: DifferenceChoice[] }) =>
            patchInvoiceJson(
                `/api/purchase-invoices/${id}/post`,
                body,
                i18n.t('common:apiErrors.purchaseInvoices.postFailed'),
            ),
        ),
    })
}

/** AUT-4594: a wrong bill goes back to the supplier; the draft is closed with the reason and never posted. */
export function useReturnPurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'return-to-vendor'],
        ...invoiceMutationOptions(queryClient, async ({ id, reason }: { id: string; reason: string }) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/return-to-vendor`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason }),
            })
            if (!response.ok) await throwHttpError(response, i18n.t('finance:purchaseBills.differences.returnFailed'))
            return response.json() as Promise<PurchaseInvoice>
        }),
    })
}

export function usePayPurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'pay'],
        ...invoiceMutationOptions(queryClient,
        ({ id, payload }: { id: string; payload: RecordPurchaseInvoicePaymentDto }) =>
            patchInvoiceJson(
                `/api/purchase-invoices/${id}/pay`,
                payload,
                i18n.t('finance:purchaseBills.payment.recordFailed'),
            ),
        ),
    })
}

export function useCancelPurchaseInvoicePayment() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'cancel-payment'],
        ...invoiceMutationOptions(queryClient,
        ({ id, paymentId, ...body }: { id: string; paymentId: string; reason: string; cancelledOn?: string }) =>
            patchInvoiceJson(
                `/api/purchase-invoices/${id}/payments/${paymentId}/cancel`,
                body,
                i18n.t('finance:purchaseBills.payment.cancelFailed'),
            ),
        ),
    })
}

export function useCancelPurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'cancel'],
        ...invoiceMutationOptions(queryClient,
        ({ id, reason }: { id: string; reason: string }) =>
            patchInvoiceJson(
                `/api/purchase-invoices/${id}/cancel`,
                { reason },
                i18n.t('finance:purchaseBills.cancel.failed'),
            ),
        ),
    })
}

/** AUT-2878: counter-entry in an open fiscal period for a posted or paid bill. */
export function useCreatePurchaseInvoiceCounterEntry() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'counter-entry'],
        ...invoiceMutationOptions(queryClient,
        async ({ id, invoiceDate, reason }: { id: string; invoiceDate: string; reason: string }) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/counter-entry`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ invoiceDate, reason }),
            })
            if (!response.ok) await throwHttpError(response, i18n.t('finance:purchaseBills.counterEntry.failed'))
            return response.json() as Promise<PurchaseInvoice>
        }),
        onSuccess: (data, variables) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(variables.id) })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(data.id) })
        },
    })
}

export function useCopyPurchaseInvoiceAsDraft() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'copy-as-draft'],
        mutationFn: async (id: string) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/copy-as-draft`, { method: 'POST' })
            if (!response.ok) await throwHttpError(response, i18n.t('finance:purchaseBills.cancel.copyFailed'))
            return response.json() as Promise<PurchaseInvoice>
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
        },
    })
}

type CursorCache = { pages?: { data: { id: string }[] }[] }

/** Cursor lists never refetch on invalidation (ADR-0035): drop the deleted draft from the cached rows and the exact count. */
function removeBillFromCursorLists(queryClient: QueryClient, id: string) {
    for (const query of queryClient.getQueryCache().findAll({ queryKey: purchaseInvoiceKeys.cursorLists() })) {
        const cache = query.state.data as CursorCache | undefined
        if (!cache?.pages?.some((page) => page.data.some((row) => row.id === id))) continue
        queryClient.setQueryData(query.queryKey, {
            ...cache,
            pages: cache.pages.map((page) => ({ ...page, data: page.data.filter((row) => row.id !== id) })),
        })
    }
    queryClient.setQueriesData<{ count: number; isCapped: boolean }>(
        { queryKey: purchaseInvoiceKeys.cappedCounts() },
        (data) => (data && !data.isCapped ? { ...data, count: Math.max(0, data.count - 1) } : data),
    )
}

export function useDeletePurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'delete'],
        mutationFn: async (id: string) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}`, {
                method: 'DELETE',
            })
            if (!response.ok) {
                await throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.deleteFailed'))
            }
            return id
        },
        onSuccess: async (id) => {
            // The deleted bill must not be refetched (404) while its page is still mounted.
            const detailKey = purchaseInvoiceKeys.detail(id)
            await queryClient.cancelQueries({ queryKey: detailKey })
            queryClient.removeQueries({ queryKey: detailKey })
            removeBillFromCursorLists(queryClient, id)
            void queryClient.invalidateQueries({
                queryKey: purchaseInvoiceKeys.all,
                predicate: (query) => query.queryHash !== hashKey(detailKey),
            })
        },
    })
}

export function useDeletePurchaseInvoiceLine() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'delete-line'],
        mutationFn: async ({ id, lineId, expectedRevision }: { id: string, lineId: string, expectedRevision?: number }) => {
            const query = expectedRevision === undefined ? '' : `?expectedRevision=${expectedRevision}`
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/lines/${lineId}${query}`, {
                method: 'DELETE',
            })
            if (!response.ok) return throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.updateFailed'))
            return response.json() as Promise<{ draft_revision?: number }>
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(variables.id) })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.unbilledAll() })
        },
    })
}
