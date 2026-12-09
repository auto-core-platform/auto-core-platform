import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { 
    UnbilledReceiptItem, 
    CreatePurchaseInvoiceDto, 
    PurchaseInvoice, 
    PurchaseInvoiceStatus,
    RecordPurchaseInvoicePaymentDto,
} from './types'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { CursorListQueryParams } from './cursor-list'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'

export const purchaseInvoiceKeys = {
    all: ['purchase-invoices'] as const,
    lists: () => [...purchaseInvoiceKeys.all, 'list'] as const,
    list: (params: PurchaseInvoicesParams = {}) => [...purchaseInvoiceKeys.lists(), params] as const,
    /** Cursor chain, separate from the offset list so a page refresh never restarts the other mode. */
    cursorLists: () => [...purchaseInvoiceKeys.all, 'cursor'] as const,
    cursorList: (params: CursorListQueryParams) => [...purchaseInvoiceKeys.cursorLists(), params] as const,
    cappedCount: (filters: CursorListQueryParams) => [...purchaseInvoiceKeys.all, 'capped-count', filters] as const,
    duplicateCheck: (vendorId: string, number: string, excludeId?: string) =>
        [...purchaseInvoiceKeys.all, 'duplicate-check', vendorId, number, excludeId ?? null] as const,
    detail: (id: string) => [...purchaseInvoiceKeys.all, 'detail', id] as const,
    unbilledAll: () => [...purchaseInvoiceKeys.all, 'unbilled'] as const,
    unbilled: (vendorId?: string, invoiceId?: string) => [...purchaseInvoiceKeys.unbilledAll(), vendorId, invoiceId] as const,
}

export function useUnbilledReceipts(vendorId: string | undefined, invoiceId?: string) {
    return useQuery<UnbilledReceiptItem[]>({
        queryKey: purchaseInvoiceKeys.unbilled(vendorId, invoiceId),
        queryFn: async () => {
            if (!vendorId) return []
            const searchParams = new URLSearchParams()
            if (invoiceId) searchParams.append('invoiceId', invoiceId)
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
        queryFn: () => readScopedOffset(scopeDigest, () => readOffsetPage(options?.offsetEpisodeKey, params.page, async () => {
            const searchParams = new URLSearchParams()
            if (params.vendorId) searchParams.append('vendorId', params.vendorId)
            if (params.status) searchParams.append('status', params.status)
            if (params.search) searchParams.append('search', params.search)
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
        })),
    })
}

export function usePurchaseInvoice(id: string) {
    return useQuery<PurchaseInvoice>({
        queryKey: purchaseInvoiceKeys.detail(id),
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}`)
            if (!response.ok) throw new Error('Failed to fetch purchase invoice')
            return response.json()
        },
        enabled: !!id,
    })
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
        mutationFn: async ({ id, payload, signal }: { id: string, payload: CreatePurchaseInvoiceDto, signal?: AbortSignal }) => {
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
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(data.id) })
        },
    })
}

export function usePostPurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'post'],
        mutationFn: async (id: string) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/post`, {
                method: 'PATCH',
            })
            if (!response.ok) throw new Error('Failed to post purchase invoice')
            return response.json() as Promise<PurchaseInvoice>
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(data.id) })
        },
    })
}

export function usePayPurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'pay'],
        mutationFn: async ({ id, payload }: { id: string; payload: RecordPurchaseInvoicePaymentDto }) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/pay`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            })
            if (!response.ok) await throwHttpError(response, i18n.t('finance:purchaseBills.payment.recordFailed'))
            return response.json() as Promise<PurchaseInvoice>
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(data.id) })
        },
    })
}

export function useCancelPurchaseInvoicePayment() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'cancel-payment'],
        mutationFn: async ({ id, paymentId, reason }: { id: string; paymentId: string; reason: string }) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/payments/${paymentId}/cancel`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason }),
            })
            if (!response.ok) await throwHttpError(response, i18n.t('finance:purchaseBills.payment.cancelFailed'))
            return response.json() as Promise<PurchaseInvoice>
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(data.id) })
        },
    })
}

export function useCancelPurchaseInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'cancel'],
        mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/cancel`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason }),
            })
            if (!response.ok) await throwHttpError(response, i18n.t('finance:purchaseBills.cancel.failed'))
            return response.json() as Promise<PurchaseInvoice>
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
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
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
        },
    })
}

export function useDeletePurchaseInvoiceLine() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...purchaseInvoiceKeys.all, 'delete-line'],
        mutationFn: async ({ id, lineId }: { id: string, lineId: string }) => {
            const response = await fetchWithAuth(`/api/purchase-invoices/${id}/lines/${lineId}`, {
                method: 'DELETE',
            })
            if (!response.ok) throw new Error('Failed to delete bill line')
            return response.json()
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(variables.id) })
            queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.unbilledAll() })
        },
    })
}
