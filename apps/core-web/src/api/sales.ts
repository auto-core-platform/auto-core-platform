import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Invoice, InvoiceListEntry } from './types'
import { fetchWithAuth } from './client'
import { withScopeContextHeader } from '@/auth/scope-context-client'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import { useCursorList } from './cursor-list'
import { throwIfSalesResponseNotOk } from './sales-api-errors'
import { saveInvoiceDraftInOrder } from './invoice-draft-version'
import { isInvoiceUpdateOptimisticEligible } from '@/features/interaction/invoice-update-eligibility'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { patchRecordInCache, restoreRecordFields } from '@/lib/optimistic-record-patch'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

/** Invoice list search and sort that the cursor endpoint takes (ADR-0035). */
export type InvoiceCursorFilters = { search?: string; status?: string }
export type InvoiceCursorParams = InvoiceCursorFilters & { sortField?: string; sortDirection?: 'asc' | 'desc'; limit?: string }

export const invoiceKeys = {
    all: ['invoices'] as const,
    detail: (id: string) => [...invoiceKeys.all, id] as const,
    billableOrders: () => [...invoiceKeys.all, 'billable-orders'] as const,
    /** Below the billable orders, so whatever reloads them reloads these rows too. */
    unbilledDeliveries: (page: number) => [...invoiceKeys.billableOrders(), 'deliveries', page] as const,
    collectivePreview: (selection: { recipientCustomerId: string; siteId: string; month: string } | null) =>
        [...invoiceKeys.all, 'collective-preview', selection] as const,
    /** Not in INVOICE_LIST_QUERY_SEGMENTS: the events of an own run would reload the page after every invoice. */
    collectiveOverview: (selection: { legalEntityId: string; month: string; page: number } | null) =>
        [...invoiceKeys.all, 'collective-overview', selection] as const,
    cursorList: (params: InvoiceCursorParams) => [...invoiceKeys.all, 'cursor-list', params] as const,
    cappedCount: (filters: InvoiceCursorFilters) => [...invoiceKeys.all, 'capped-count', filters] as const,
    orderCostBearers: (orderId: string, signature: string) =>
        [...invoiceKeys.all, 'order-cost-bearers', orderId, signature] as const,
}

const KNOWN_INVOICE_CURSOR_SORTS = new Set(['date', 'invoice_number', 'number'])
const UNPAGED_INVOICE_SORTS = new Set(['customer', 'status', 'total_gross', 'due_date'])

/**
 * Known cursor sorts may fall back to the unpaged list via the ADR-0038 offset latch if the server rejects them.
 * Unknown sort fields stay on the cursor list and surface the API 400 error.
 */
export function isKnownInvoiceCursorSort(sortField?: string): boolean {
    return sortField === undefined || KNOWN_INVOICE_CURSOR_SORTS.has(sortField)
}

/**
 * Sorts the invoice cursor API approves; customer, status and total keep the unpaged list (ADR-0035 §3).
 * Unknown sort fields stay in cursor mode so the API rejects them instead of silently falling back.
 */
export function isInvoiceCursorSort(sortField?: string): boolean {
    return sortField === undefined || !UNPAGED_INVOICE_SORTS.has(sortField)
}

/** Infinite invoice list (cap 2,000 rows) with its capped count; idle while the unpaged list is in charge. */
function invoiceCursorEpisodeKey(params: InvoiceCursorParams) {
    return JSON.stringify({
        search: params.search ?? '',
        ...(params.status ? { status: params.status } : {}),
        sortField: params.sortField ?? '',
        sortDirection: params.sortDirection ?? '',
    })
}

export function useInvoiceCursorList(
    params: InvoiceCursorParams,
    enabled: boolean,
    options?: { allowOffsetLatch?: boolean },
) {
    const filters = { search: params.search, status: params.status }
    return useCursorList<Invoice>({
        enabled,
        allowOffsetLatch: options?.allowOffsetLatch,
        path: '/api/sales/invoices',
        countPath: '/api/sales/invoices/capped-count',
        semanticEpisodeKey: invoiceCursorEpisodeKey(params),
        listKey: invoiceKeys.cursorList(params),
        countKey: invoiceKeys.cappedCount(filters),
        params,
        countParams: filters,
    })
}

export interface CreateInvoicePayload {
    customerId: string
    vehicleId?: string
    items: {
        /** AUT-4908: the stored draft line, sent while the draft has linked lines. */
        id?: string
        catalogItemId?: string
        workshopTaskLineItemId?: string
        description: string
        quantity: number
        unitPrice: number
        taxRate: number
    }[]
    /** AUT-3341: discount on the whole invoice; omitted keeps the stored one. */
    globalDiscountType?: 'PERCENTAGE' | 'FLAT_AMOUNT' | null
    globalDiscountValue?: number | null
    notes?: string
    internalNotes?: string
    /** Supply date (period start) as yyyy-MM-dd; null clears it. */
    supplyDateFrom?: string | null
    supplyDateTo?: string | null
    /** Due date as yyyy-MM-dd; only sent once set by hand, never before the invoice date. */
    dueDate?: string | null
}

type UpdateInvoiceVariables = {
    id: string
    payload: CreateInvoicePayload
    signal?: AbortSignal
    /** Set only for a note edit. Prices and lines omit it and stay server-confirmed. */
    changedFields?: readonly string[]
}

function invoiceNotePatch(payload: CreateInvoicePayload) {
    return {
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
        ...(payload.internalNotes !== undefined ? { internal_notes: payload.internalNotes } : {}),
    }
}

function invoiceNoteFields(payload: CreateInvoicePayload) {
    return [
        payload.notes !== undefined ? 'notes' : '',
        payload.internalNotes !== undefined ? 'internal_notes' : '',
    ].filter((field) => field.length > 0)
}

const updateInvoiceOptimistic = optimisticMutationOptions<unknown, UpdateInvoiceVariables>({
    queryKey: ({ id }) => invoiceKeys.detail(id),
    mutationKey: [...invoiceKeys.all, 'update'],
    entityId: ({ id }) => id,
    shouldOptimistic: isInvoiceUpdateOptimisticEligible,
    apply: (cache, { id, payload }) => patchRecordInCache(cache, id, invoiceNotePatch(payload)),
    revert: (cache, { id, payload }, snapshot) =>
        restoreRecordFields(cache, id, invoiceNoteFields(payload), snapshot),
})

export function useUpdateInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        ...updateInvoiceOptimistic,
        mutationFn: ({ id, payload, signal }: UpdateInvoiceVariables) =>
            saveInvoiceDraftInOrder(id, signal, async (expectedUpdatedAt) => {
                const response = await fetchWithAuth(`/api/sales/invoices/${id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...payload, expectedUpdatedAt }),
                })
                await throwIfSalesResponseNotOk(response, 'Failed to update invoice')
                return response.json() as Promise<Invoice>
            }),
        onSuccess: (data, variables) => {
            // The save answer has no UID threshold; only the detail read does, and a draft keeps its seller.
            queryClient.setQueryData(invoiceKeys.detail(data.id), (previous: Invoice | undefined) => ({
                recipient_uid_threshold_gross: previous?.recipient_uid_threshold_gross,
                // AUT-4910: an answer without the order must not unmount the order number field.
                ...(previous?.customer_id === data.customer_id ? { sales_order: previous?.sales_order } : {}),
                ...data,
            }))
            if (!isInvoiceUpdateOptimisticEligible(variables)) {
                queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
            }
        },
    })
}

export type FinalizeInvoiceInput =
    | string
    | {
          invoiceId: string
          overrideCustomerBlock?: boolean
          blockOverrideReason?: string
          /** AUT-4437: the user confirmed that the unbilled order quantity is dropped. */
          dropUnbilledQuantity?: boolean
          /** AUT-3328: the dialog named the unusual dates and the user confirmed. */
          confirmUnusualDates?: boolean
          /** AUT-4910: why owner or admin issue without the customer's order number. */
          payerReferenceOverrideReason?: string
      }

export function useFinalizeInvoice() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...invoiceKeys.all, 'finalize'],
        mutationFn: async (input: FinalizeInvoiceInput) => {
            const invoiceId = typeof input === 'string' ? input : input.invoiceId
            const options =
                typeof input === 'string'
                    ? null
                    : {
                          ...(input.overrideCustomerBlock
                              ? {
                                    overrideCustomerBlock: input.overrideCustomerBlock,
                                    blockOverrideReason: input.blockOverrideReason,
                                }
                              : {}),
                          ...(input.dropUnbilledQuantity ? { dropUnbilledQuantity: true } : {}),
                          ...(input.confirmUnusualDates ? { confirmUnusualDates: true } : {}),
                          ...(input.payerReferenceOverrideReason
                              ? { payerReferenceOverrideReason: input.payerReferenceOverrideReason }
                              : {}),
                      }
            const body = options && Object.keys(options).length > 0 ? JSON.stringify(options) : undefined
            const response = await fetchWithAuth(`/api/sales/invoices/${invoiceId}/finalize`, {
                method: 'PUT',
                ...(body ? { headers: { 'Content-Type': 'application/json' }, body } : {}),
            })
            await throwIfSalesResponseNotOk(response, 'Failed to finalize invoice')
            return response.json() as Promise<Invoice>
        },
        onSuccess: (data) => {
            queryClient.setQueryData(invoiceKeys.detail(data.id), data)
            queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
        },
    })
}

/** The API answers at most 100 invoices per request (AUT-2538); the browser-side list reads pages up to the 2,000-row cap of the cursor list. */
const INVOICE_OFFSET_PAGE_SIZE = 100
const INVOICE_OFFSET_MAX_PAGES = 20

/** `scopeDigest`: the invoice list's scope gate (its own key, so a detail entry `[...all, id]` is never shadowed). */
export function useInvoices(options?: { enabled?: boolean; scopeDigest?: string; search?: string }) {
    const scopeDigest = options?.scopeDigest
    const search = options?.search
    const searchParam = search ? `&search=${encodeURIComponent(search)}` : ''
    const unpagedKey = [...invoiceKeys.all, 'unpaged', ...(search ? [search] : [])]
    return useQuery<InvoiceListEntry[]>({
        queryKey: scopeDigest === undefined && !search ? invoiceKeys.all : scopedOffsetKey(unpagedKey, scopeDigest),
        enabled: options?.enabled ?? true,
        queryFn: () => readScopedOffset(scopeDigest, async () => {
            const invoices: InvoiceListEntry[] = []
            for (let page = 1; page <= INVOICE_OFFSET_MAX_PAGES; page += 1) {
                const response = await fetchWithAuth(`/api/sales/invoices?limit=${INVOICE_OFFSET_PAGE_SIZE}&page=${page}${searchParam}`, withScopeContextHeader())
                if (!response.ok) throw new Error('Failed to fetch invoices')
                const rows = (await response.json()) as InvoiceListEntry[]
                const known = new Set(invoices.map((invoice) => invoice.id))
                invoices.push(...rows.filter((row) => !known.has(row.id)))
                if (rows.length < INVOICE_OFFSET_PAGE_SIZE) break
            }
            return invoices
        }),
    })
}

export const INVOICE_DETAIL_STALE_MS = DETAIL_PREFETCH_STALE_MS

export function invoiceDetailQueryOptions(id: string) {
    return {
        queryKey: invoiceKeys.detail(id),
        queryFn: async () => {
             const response = await fetchWithAuth(`/api/sales/invoices/${id}`)
             if (!response.ok) {
                await throwHttpError(response, i18n.t('common:apiErrors.sales.fetchInvoiceFailed'))
             }
             return response.json() as Promise<Invoice>
        },
        staleTime: INVOICE_DETAIL_STALE_MS,
        gcTime: DETAIL_PREFETCH_GC_MS,
    }
}

export function useInvoice(id: string) {
    return useQuery<Invoice>({
        ...invoiceDetailQueryOptions(id),
        enabled: !!id,
    })
}
