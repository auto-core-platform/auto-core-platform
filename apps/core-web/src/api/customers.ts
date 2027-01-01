import type { CustomerPaymentMode } from './types'
import { keepPreviousData, useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import type {
    Customer,
    NormalizedCustomer,
    NormalizedWorkshopOrder,
    NormalizedWorkshopTaskLineItem,
} from './types'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { throwApiResponseError } from './api-error'
import { saveWithConflictChoice } from './customer-conflict'
import { consentPreferencesKey } from './customer-consent-keys'
import { fetchWithAuth } from './client'
import type { CursorListQueryParams } from './cursor-list'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { isCustomerUpdateOptimisticEligible } from '@/features/interaction/customer-vehicle-update-eligibility'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { infiniteListQueryOptions, refreshInfiniteLists, removeRowFromInfiniteLists } from '@/lib/infinite-list-query'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { patchRecordInCache, restoreRecordFields } from '@/lib/optimistic-record-patch'

export const customerKeys = {
    all: ['customers'] as const,
    lists: () => [...customerKeys.all, 'list'] as const,
    list: (queryParams?: DataTableQueryParams) => [...customerKeys.lists(), queryParams] as const,
    /** ADR-0035 infinite customer list; its own family so an offset refresh never restarts the cursor chain. */
    cursorLists: () => [...customerKeys.all, 'cursor'] as const,
    cursorList: (params: CursorListQueryParams) =>
        [...customerKeys.cursorLists(), params] as const,
    cappedCounts: () => [...customerKeys.all, 'capped-count'] as const,
    cappedCount: (filters: CursorListQueryParams) =>
        [...customerKeys.cappedCounts(), filters] as const,
    detail: (id: string) => [...customerKeys.all, 'detail', id] as const,
    erasureStatus: (id: string) => [...customerKeys.detail(id), 'erasure-status'] as const,
    notes: (id: string) => [...customerKeys.detail(id), 'notes'] as const,
    mergePreview: (id: string, targetId: string | undefined) =>
        [...customerKeys.detail(id), 'merge-preview', targetId] as const,
    activity: (id: string, types?: readonly string[]) =>
        [...customerKeys.detail(id), 'activity', ...(types && types.length > 0 ? [types.join(',')] : [])] as const,
}

type CustomerListResponse = {
    data: Customer[]
    meta: {
        total: number
        page: number
        pageSize: number
        pageCount: number
        /** Picker only: nothing matched, `data` holds similar names. */
        similar?: boolean
    }
}

type RawWorkshopTaskLineItem = Partial<NormalizedWorkshopTaskLineItem> & {
    quantity?: string | number
    qty?: string | number
    unitPrice?: string | number
    unit_price?: string | number
}

type RawWorkshopTask = {
    lineItems?: RawWorkshopTaskLineItem[]
    line_items?: RawWorkshopTaskLineItem[]
}

type RawWorkshopOrder = {
    tasks?: RawWorkshopTask[]
}

function toNumber(value: unknown) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

function normalizeWorkshopOrders(workshopOrders: RawWorkshopOrder[] | undefined): NormalizedWorkshopOrder[] {
    return (workshopOrders ?? []).map((order) => ({
        ...order,
        tasks: (order.tasks ?? []).map((task) => ({
            ...task,
            lineItems: (task.lineItems ?? task.line_items ?? []).map((line) => ({
                ...line,
                qty: toNumber(line.qty ?? line.quantity),
                quantity: toNumber(line.quantity ?? line.qty),
                unitPrice: toNumber(line.unitPrice ?? line.unit_price),
            })),
        })),
    })) as NormalizedWorkshopOrder[]
}

export function useCustomers(
    queryParams?: DataTableQueryParams,
    options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string },
) {
    const scopeDigest = options?.scopeDigest
    return useQuery<CustomerListResponse>({
        queryKey: scopedOffsetKey(customerKeys.list(queryParams), scopeDigest),
        enabled: options?.enabled ?? true,
        ...(options?.fresh ? { staleTime: 0 } : {}),
        placeholderData: keepPreviousData,
        queryFn: () =>
            readScopedOffset(scopeDigest, () =>
                readOffsetPage(options?.offsetEpisodeKey, queryParams?.page, async () => {
                    let url = '/api/customers'
                    if (queryParams) {
                        const params = new URLSearchParams()
                        params.append('page', String(queryParams.page))
                        params.append('pageSize', String(queryParams.pageSize))
                        if (queryParams.search) params.append('search', queryParams.search)
                        if (queryParams.sortField) params.append('sortField', queryParams.sortField)
                        if (queryParams.sortDirection) params.append('sortDirection', queryParams.sortDirection)

                        for (const field of ['type', 'restricted', 'privacy_stale', 'advertising_blocked', 'picker']) {
                            const value = queryParams.filters.find((f) => f.field === field)?.value
                            if (value) params.append(field, value)
                        }

                        url += `?${params.toString()}`
                    }

                    const response = await fetchWithAuth(url)
                    if (!response.ok) throw new Error('Failed to fetch customers')
                    return response.json()
                }),
            ),
    })
}

/** One customer as the detail route answers it: with all phone numbers, preferred first (AUT-4905). */
export type CustomerRecord = NormalizedCustomer & { phone_numbers?: CustomerPhoneNumber[] }

export const CUSTOMER_DETAIL_STALE_MS = DETAIL_PREFETCH_STALE_MS

export function customerDetailQueryOptions<TCustomer = CustomerRecord>(id: string) {
    return {
        queryKey: customerKeys.detail(id),
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/customers/${id}`)
            if (!response.ok) throw new Error('Failed to fetch customer')
            const json = await response.json()
            return {
                ...json,
                workshop_orders: normalizeWorkshopOrders(json.workshop_orders),
                open_workshop_orders: json.open_workshop_orders ? normalizeWorkshopOrders(json.open_workshop_orders) : undefined,
            } as TCustomer
        },
        staleTime: CUSTOMER_DETAIL_STALE_MS,
        gcTime: DETAIL_PREFETCH_GC_MS,
    }
}

export type CustomerInvoiceHistoryPage = {
    invoices: Array<Record<string, unknown> & { id: string }>
    invoices_meta: { page: number; totalCount: number; hasMore: boolean }
}

/** One further page of the customer's invoice history (page size = server default). */
export async function fetchCustomerInvoiceHistoryPage(id: string, page: number): Promise<CustomerInvoiceHistoryPage> {
    const response = await fetchWithAuth(`/api/customers/${id}?historyPage=${page}`)
    if (!response.ok) throw new Error('Failed to fetch customer invoices')
    const json = await response.json()
    return { invoices: json.invoices ?? [], invoices_meta: json.invoices_meta }
}

export function useCustomer<TCustomer = CustomerRecord>(id: string) {
    return useQuery<TCustomer>({
        ...customerDetailQueryOptions<TCustomer>(id),
        enabled: !!id,
    })
}

export function useCreateCustomer() {
    const queryClient = useQueryClient()
    
    return useMutation({
        mutationKey: [...customerKeys.all, 'create'],
        mutationFn: async (customer: Partial<Customer>) => {
            const response = await fetchWithAuth('/api/customers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(customer),
            })
            if (!response.ok) await throwApiResponseError(response, 'Failed to create customer')
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: customerKeys.all })
            // Cursor lists never refetch on invalidation: reload page one and the count so the counter matches the rows.
            void refreshInfiniteLists(queryClient, customerKeys.cursorLists())
        },
    })
}

type UpdateCustomerVariables = {
    id: string
    /** `phone_numbers` is the complete list, preferred first (AUT-4905). */
    data: Partial<Customer> & { phone_numbers?: CustomerPhoneNumber[] }
    /** AUT-4447: the record as the editor showed it; a field changed meanwhile then asks instead of overwriting. */
    seen?: object
    shown?: Record<string, string>
}

/** One customer write; with `seen` it names the old values and offers the choice on a refusal. */
async function patchCustomer(path: string, id: string, failure: string, { data, seen, shown }: Omit<UpdateCustomerVariables, 'id' | 'data'> & { data: object }) {
    const send = async (body: object) => {
        const response = await fetchWithAuth(path, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        })
        if (!response.ok) await throwApiResponseError(response, failure)
        return response.json()
    }
    if (!seen) return send(data)
    return saveWithConflictChoice({
        data,
        seen,
        shown,
        send,
        // Read past the query cache, so no open editor loses what was typed.
        readCurrent: async () => {
            const response = await fetchWithAuth(`/api/customers/${id}`)
            if (!response.ok) await throwApiResponseError(response, failure)
            return response.json()
        },
    })
}

// Descriptive fields only (see the predicate); list pages and the detail are patched together.
const updateCustomerOptimistic = optimisticMutationOptions<unknown, UpdateCustomerVariables>({
    queryKey: ({ id }) => customerKeys.detail(id),
    mutationKey: [...customerKeys.all, 'update'],
    entityId: ({ id }) => id,
    shouldOptimistic: isCustomerUpdateOptimisticEligible,
    apply: (cache, { id, data }) => patchRecordInCache(cache, id, data),
    revert: (cache, { id, data }, snapshot) => restoreRecordFields(cache, id, Object.keys(data), snapshot),
    prefixCaches: [
        {
            queryKey: () => customerKeys.lists(),
            apply: (cache, { id, data }) => patchRecordInCache(cache, id, data),
            revert: (cache, { id, data }, snapshot) => restoreRecordFields(cache, id, Object.keys(data), snapshot),
        },
    ],
})

/**
 * Views outside the customer keys that show the address or its confirmation (AUT-2834). Written out here because
 * importing their API modules would add them to the startup bundle; the hook's test checks them against the real keys.
 */
const EMAIL_CONFIRMATION_VIEW_ROOTS = [
    ['customer-consent'], // privacy card: send link by e-mail
    ['workshop', 'order'], // "Fertigmelden"
    ['workshop', 'search'], // planner: send appointment confirmation
    ['workshop', 'estimates', 'signature-options'], // estimate signature by e-mail
    ['invoice-deliveries'], // invoice: recipient of "Senden" (AUT-3332)
]

/** Invoice reads carry the customer's address and UID. Written out for the same reason as the roots above. */
const INVOICE_VIEW_ROOT = ['invoices']

export function useUpdateCustomer() {
    const queryClient = useQueryClient()

    return useMutation({
        ...updateCustomerOptimistic,
        mutationFn: ({ id, ...variables }: UpdateCustomerVariables) =>
            patchCustomer(`/api/customers/${id}`, id, 'Failed to update customer', variables),
        // An optimistic edit is reconciled by the helper on settle; a server-confirmed one (e-mail, tax id, type) refetches here.
        onSuccess: (_data, variables) => {
            // SMS and phone permission depend on the stored number, whatever is answered about the new one (AUT-4700).
            if ('phone' in variables.data || 'phone_numbers' in variables.data) {
                void queryClient.invalidateQueries({ queryKey: consentPreferencesKey(variables.id) })
            }
            // An invoice draft shows the customer's address and UID: it reads them again when reopened.
            queryClient.removeQueries({ queryKey: INVOICE_VIEW_ROOT, type: 'inactive' })
            if (isCustomerUpdateOptimisticEligible(variables)) return
            const refreshed = queryClient.invalidateQueries({ queryKey: customerKeys.all })
            // The save waits for these too, so no view still shows the old confirmation.
            if ('email' in variables.data || 'contact_email_ok' in variables.data) {
                return Promise.all([
                    refreshed,
                    ...EMAIL_CONFIRMATION_VIEW_ROOTS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
                ])
            }
        },
    })
}

/** AUT-2827: the payment terms have their own permission and route; accounting holds no other customer write. */
export type PaymentTermsWrite = Pick<Customer, 'payment_terms_days' | 'payment_terms_text'> & {
    payment_mode?: CustomerPaymentMode
    credit_limit?: number | null
    parts_discount_percent?: number | null
}

export function useUpdateCustomerPaymentTerms() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: [...customerKeys.all, 'payment-terms'],
        mutationFn: ({ id, ...variables }: { id: string; data: PaymentTermsWrite; seen?: object }) =>
            patchCustomer(`/api/customers/${id}/payment-terms`, id, 'Failed to update payment terms', variables),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: customerKeys.all }),
    })
}

/** AUT-4526: own permission and route, like the payment terms. */
export function useUpdateCustomerCollectiveBilling() {
    const queryClient = useQueryClient()

    return useMutation({
        mutationKey: [...customerKeys.all, 'collective-billing'],
        mutationFn: ({ id, ...variables }: { id: string; data: { counter_collective_billing: boolean }; seen?: object }) =>
            patchCustomer(`/api/customers/${id}/collective-billing`, id, 'Failed to update collective billing', variables),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: customerKeys.all }),
    })
}

export function useDeleteCustomer() {
    const queryClient = useQueryClient()
    
    return useMutation({
        mutationKey: [...customerKeys.all, 'delete'],
        mutationFn: async (id: string) => {
            const response = await fetchWithAuth(`/api/customers/${id}`, {
                method: 'DELETE',
            })
            if (!response.ok) {
                await throwHttpError(response, i18n.t('common:apiErrors.customers.deleteFailed'))
            }
            return response.json()
        },
        onSuccess: (_result, id) => {
            // Cursor lists keep their loaded pages: the row is removed and the count adjusted, not refetched (AUT-2817).
            removeRowFromInfiniteLists(queryClient, customerKeys.cursorLists(), id)
            queryClient.invalidateQueries({ queryKey: customerKeys.all })
        },
    })
}

export type CustomerActivityType =
    | 'workshop_order'
    | 'sales_order'
    | 'invoice'
    | 'credit_note'
    | 'email'
    | 'consent'
    | 'vehicle_notice'
    | 'loaner_booking'
    | 'customer_note'
    | 'task'
    | 'dunning_notice'
    | 'audit'
    | 'pickerl_contact'
    | 'warranty_follow_up'

export type CustomerActivityItem = {
    id: string
    type: CustomerActivityType
    occurred_at: string
    title: string
    ref_id: string
    ref_link: string | null
    summary: Record<string, unknown>
}

export type CustomerActivityResponse = {
    data: CustomerActivityItem[]
    meta: {
        nextCursor: string | null
        hasNextPage: boolean
        limit: number
    }
}

export function useCustomerActivity(customerId: string, types: readonly CustomerActivityType[] = []) {
    return useInfiniteQuery<CustomerActivityResponse>({
        queryKey: customerKeys.activity(customerId, types),
        initialPageParam: undefined as string | undefined,
        enabled: !!customerId,
        ...infiniteListQueryOptions(),
        getNextPageParam: (lastPage) =>
            lastPage?.meta?.hasNextPage ? (lastPage.meta.nextCursor ?? undefined) : undefined,
        queryFn: async ({ pageParam }) => {
            const params = new URLSearchParams()
            params.set('limit', '25')
            if (typeof pageParam === 'string' && pageParam.length > 0) {
                params.set('cursor', pageParam)
            }
            if (types.length > 0) {
                params.set('types', types.join(','))
            }
            const response = await fetchWithAuth(`/api/customers/${customerId}/activity?${params.toString()}`)
            if (!response.ok) {
                await throwApiResponseError(response, 'Failed to fetch customer activity')
            }
            return response.json()
        },
    })
}

export type CustomerNote = {
    id: string
    customer_id: string
    body: string
    pinned: boolean
    author_member_id: string | null
    author_role: string | null
    retention_class: 'OPERATIONAL' | 'CLAIMS_3Y'
    retain_until: string
    legal_hold: boolean
    created_at: string
    updated_at: string
}

export function useCustomerNotes(customerId: string, enabled = true) {
    return useQuery<{ data: CustomerNote[] }>({
        queryKey: customerKeys.notes(customerId),
        enabled: !!customerId && enabled,
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/customers/${customerId}/notes`)
            if (!response.ok) {
                await throwApiResponseError(response, 'Failed to fetch customer notes')
            }
            return response.json()
        },
    })
}

export function useCreateCustomerNote(customerId: string) {
    const queryClient = useQueryClient()
    return useMutation<CustomerNote, Error, { body: string; pinned?: boolean }>({
        mutationKey: ['customer', 'note', 'create'],
        mutationFn: async (payload) => {
            const response = await fetchWithAuth(`/api/customers/${customerId}/notes`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            })
            if (!response.ok) {
                await throwApiResponseError(response, 'Failed to create customer note')
            }
            return response.json()
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: customerKeys.notes(customerId) })
            void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) })
        },
    })
}

export function useUpdateCustomerNote(customerId: string) {
    const queryClient = useQueryClient()
    return useMutation<CustomerNote, Error, { noteId: string; body: string }>({
        mutationKey: ['customer', 'note', 'update'],
        mutationFn: async ({ noteId, body }) => {
            const response = await fetchWithAuth(`/api/customers/${customerId}/notes/${noteId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ body }),
            })
            if (!response.ok) {
                await throwApiResponseError(response, 'Failed to update customer note')
            }
            return response.json()
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: customerKeys.notes(customerId) })
            void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) })
        },
    })
}

export function usePinCustomerNote(customerId: string) {
    const queryClient = useQueryClient()
    return useMutation<CustomerNote, Error, { noteId: string; pinned: boolean }>({
        mutationKey: ['customer', 'note', 'pin'],
        mutationFn: async ({ noteId, pinned }) => {
            const response = await fetchWithAuth(`/api/customers/${customerId}/notes/${noteId}/pin`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pinned }),
            })
            if (!response.ok) {
                await throwApiResponseError(response, 'Failed to pin customer note')
            }
            return response.json()
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: customerKeys.notes(customerId) })
        },
    })
}

export function useDeleteCustomerNote(customerId: string) {
    const queryClient = useQueryClient()
    return useMutation<{ id: string; deleted: boolean }, Error, { noteId: string }>({
        mutationKey: ['customer', 'note', 'delete'],
        mutationFn: async ({ noteId }) => {
            const response = await fetchWithAuth(`/api/customers/${customerId}/notes/${noteId}`, {
                method: 'DELETE',
            })
            if (!response.ok) {
                await throwApiResponseError(response, 'Failed to delete customer note')
            }
            return response.json()
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: customerKeys.notes(customerId) })
            void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) })
        },
    })
}

export function useLiftCustomerLegacyRestriction() {
    const queryClient = useQueryClient()
    return useMutation<Customer, Error, string>({
        mutationKey: ['customers', 'lift-legacy-restriction'],
        mutationFn: async (id) => {
            const response = await fetchWithAuth(`/api/customers/${id}/lift-legacy-restriction`, {
                method: 'POST',
            })
            if (!response.ok) {
                await throwApiResponseError(response, i18n.t('customers:detail.liftRestrictionFailed'))
            }
            return response.json()
        },
        onSuccess: (_data, id) => {
            void queryClient.invalidateQueries({ queryKey: customerKeys.detail(id) })
            void queryClient.invalidateQueries({ queryKey: customerKeys.lists() })
            void queryClient.invalidateQueries({ queryKey: customerKeys.cursorLists() })
            void queryClient.invalidateQueries({ queryKey: customerKeys.cappedCounts() })
        },
    })
}
