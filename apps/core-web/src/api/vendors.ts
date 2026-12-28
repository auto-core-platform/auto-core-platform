import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { isVendorUpdateOptimisticEligible } from '@/features/interaction/parts-purchasing-update-eligibility'
import { refreshInfiniteLists, removeRowFromInfiniteLists } from '@/lib/infinite-list-query'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { patchRecordInCache, restoreRecordFields } from '@/lib/optimistic-record-patch'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { buildDataTableUrl } from './data-table-query'
import type { Vendor, VendorArticle, VendorHistoryEntry, VendorOpenOrders } from './types'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import { vendorKeys } from './vendor-keys'

const VENDORS_API = '/api/vendors'


type VendorListResponse = {
    data: Vendor[]
    meta: {
        total: number
        page: number
        pageSize: number
        pageCount: number
    }
}

export function useVendors(
    queryParams?: DataTableQueryParams,
    /** Offset fallback under the scope gate. Cursor mode leaves this idle. */
    options?: {
        enabled?: boolean
        offsetEpisodeKey?: string
        fresh?: boolean
        scopeDigest?: string
        /** AUT-1835: deactivated vendors are hidden unless asked for. */
        includeInactive?: boolean
    },
) {
    const scopeDigest = options?.scopeDigest
    const includeInactive = options?.includeInactive ?? false
    return useQuery<VendorListResponse>({
        queryKey: scopedOffsetKey(vendorKeys.list(queryParams, includeInactive), scopeDigest),
        enabled: options?.enabled ?? true,
        ...(options?.fresh ? { staleTime: 0 } : {}),
        placeholderData: keepPreviousData,
        queryFn: () =>
            readScopedOffset(scopeDigest, () =>
                readOffsetPage(options?.offsetEpisodeKey, queryParams?.page, async () => {
                    // Without table params the helper returns the bare path, so the flag is added here.
                    const url = queryParams
                        ? buildDataTableUrl(VENDORS_API, queryParams, {
                              searchFallbackFilterFields: ['name'],
                              exactFilterMap: { supportedBrands: 'brandIds', requiredBrandIds: 'requiredBrandIds' },
                              extraParams: includeInactive ? { includeInactive: 'true' } : undefined,
                          })
                        : includeInactive
                          ? `${VENDORS_API}?includeInactive=true`
                          : VENDORS_API
                    const res = await fetchWithAuth(url)
                    if (!res.ok) throw new Error('Failed to fetch vendors')
                    return res.json()
                }),
            ),
    })
}

export function vendorDetailQuery<TVendor = Vendor>(id: string) {
    return {
        queryKey: vendorKeys.detail(id),
        queryFn: async (): Promise<TVendor | null> => {
            const res = await fetchWithAuth(`${VENDORS_API}/${id}`)
            if (res.status === 404 || res.status === 400) return null
            if (!res.ok) throw new Error('Failed to fetch vendor')
            return res.json()
        },
    }
}

export function useVendor<TVendor = Vendor>(id: string) {
    return useQuery<TVendor | null, Error, TVendor | undefined>({
        ...vendorDetailQuery<TVendor>(id),
        select: (vendor) => vendor ?? undefined,
        enabled: !!id,
    })
}

export function useCreateVendor() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...vendorKeys.all, 'create'],
        mutationFn: async (data: {
            name: string;
            email?: string | null;
            account_number?: string | null;
            brandIds: number[];
            /** AUT-3710: the optional entries of the create dialog, already in request casing. */
            details?: object;
        }) => {
            const res = await fetchWithAuth(VENDORS_API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: data.name,
                    email: data.email ?? null,
                    accountNumber: data.account_number ?? null,
                    brandIds: data.brandIds,
                    ...data.details,
                }),
            })
            if (!res.ok) await throwApiResponseError(res, 'Failed to create vendor')
            return res.json() as Promise<{ id: string }>
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: vendorKeys.all })
            // Cursor lists never refetch on invalidation: load page one again so the new row appears.
            void refreshInfiniteLists(queryClient, vendorKeys.cursorLists())
        },
    })
}

type UpdateVendorVariables = { id: string; data: Partial<Vendor> & {
        brandIds?: number[]
        /** AUT-1828: null or empty clears the bank detail. */
        iban?: string | null
        bic?: string | null
        /** AUT-3702: required to replace or clear a stored IBAN. */
        bankConfirmation?: { contactName: string; confirmedOn: string }
        /** AUT-1537: null clears a term. */
        paymentTermDays?: number | null
        skontoDays?: number | null
        skontoPercent?: number | null
        /** AUT-3274: null clears the preset cost type. */
        defaultCostType?: Vendor['default_cost_type']
        /** AUT-1835: false deactivates the vendor, true reactivates it. */
        isActive?: boolean
        /** AUT-1829: an empty string clears the value. */
        addressStreet?: string
        addressZip?: string
        addressCity?: string
        addressCountry?: string
        vatId?: string
        /** AUT-3723: ordering and delivery data; null or an empty string clears. */
        deliveryLeadDays?: number | null
        orderCutoffTime?: string
        orderPortalUrl?: string
        extraAddresses?: NonNullable<Vendor['extra_addresses']>
        /** AUT-3701: the values the sent fields were based on; the server answers 409 if they changed. */
        expected?: object
    }
}

const updateVendorOptimistic = optimisticMutationOptions<unknown, UpdateVendorVariables>({
    queryKey: ({ id }) => vendorKeys.detail(id),
    mutationKey: [...vendorKeys.all, 'update'],
    entityId: ({ id }) => id,
    shouldOptimistic: isVendorUpdateOptimisticEligible,
    apply: (cache, { id, data }) => patchRecordInCache(cache, id, data),
    revert: (cache, { id, data }, snapshot) => restoreRecordFields(cache, id, Object.keys(data), snapshot),
    prefixCaches: [
        {
            queryKey: () => vendorKeys.lists(),
            apply: (cache, { id, data }) => patchRecordInCache(cache, id, data),
            revert: (cache, { id, data }, snapshot) => restoreRecordFields(cache, id, Object.keys(data), snapshot),
        },
    ],
})

export function useUpdateVendor() {
    const queryClient = useQueryClient()
    return useMutation({
        ...updateVendorOptimistic,
        mutationFn: async ({ id, data }: UpdateVendorVariables) => {
            const res = await fetchWithAuth(`${VENDORS_API}/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: data.name,
                    // A cleared inline edit sends '': optional fields are stored as null.
                    email: data.email === '' ? null : data.email,
                    accountNumber: data.account_number === '' ? null : data.account_number,
                    phone: data.phone,
                    ownCustomerNumber: data.own_customer_number,
                    contacts: data.contacts,
                    iban: data.iban,
                    bic: data.bic,
                    bankConfirmation: data.bankConfirmation,
                    brandIds: data.brandIds,
                    paymentTermDays: data.paymentTermDays,
                    skontoDays: data.skontoDays,
                    skontoPercent: data.skontoPercent,
                    defaultCostType: data.defaultCostType,
                    isActive: data.isActive,
                    addressStreet: data.addressStreet,
                    addressZip: data.addressZip,
                    addressCity: data.addressCity,
                    addressCountry: data.addressCountry,
                    vatId: data.vatId,
                    deliveryLeadDays: data.deliveryLeadDays,
                    orderCutoffTime: data.orderCutoffTime,
                    orderPortalUrl: data.orderPortalUrl,
                    extraAddresses: data.extraAddresses,
                    expected: data.expected,
                }),
            })
            if (!res.ok) await throwApiResponseError(res, 'Failed to update vendor')
            return res.json()
        },
        // An optimistic edit is reconciled by the helper on settle. Brands stay server-confirmed and refetch here.
        onSuccess: (_data, variables) => {
            void queryClient.invalidateQueries({ queryKey: vendorKeys.history(variables.id) })
            if (!isVendorUpdateOptimisticEligible(variables)) {
                // The migrated cursor lists are not refetched on invalidation ("Liste aktualisieren"), so the status shows at once.
                if (variables.data.isActive !== undefined) {
                    const patch = { is_active: variables.data.isActive }
                    for (const query of queryClient.getQueryCache().findAll({ queryKey: vendorKeys.cursorLists() })) {
                        queryClient.setQueryData(query.queryKey, (cache: unknown) => patchRecordInCache(cache, variables.id, patch))
                    }
                }
                queryClient.invalidateQueries({ queryKey: vendorKeys.all })
            }
        },
    })
}

export function useDeleteVendor() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...vendorKeys.all, 'delete'],
        mutationFn: async (id: string) => {
            const res = await fetchWithAuth(`${VENDORS_API}/${id}`, {
                method: 'DELETE',
            })
            if (!res.ok) await throwApiResponseError(res, 'Failed to delete vendor')
            return id
        },
        onSuccess: (id) => {
            // Cursor lists keep their loaded pages (R7): the row is removed and the count adjusted, not refetched.
            removeRowFromInfiniteLists(queryClient, vendorKeys.cursorLists(), id)
            queryClient.removeQueries({ queryKey: vendorKeys.detail(id) })
            void queryClient.invalidateQueries({ queryKey: vendorKeys.lists() })
        },
    })
}

/** All article links of the supplier, or with `catalogItemId` only those of one part (order line hint). */
export function useVendorArticles(vendorId: string | null | undefined, catalogItemId?: string) {
    const filter = catalogItemId ? `?catalogItemId=${catalogItemId}` : ''
    return useQuery({
        queryKey: catalogItemId ? [...vendorKeys.articles(vendorId ?? ''), catalogItemId] : vendorKeys.articles(vendorId ?? ''),
        enabled: Boolean(vendorId),
        queryFn: async () => {
            const res = await fetchWithAuth(`${VENDORS_API}/${vendorId}/articles${filter}`)
            if (!res.ok) {
                await throwHttpError(res, i18n.t('common:apiErrors.vendors.articlesLoadFailed'))
            }
            return res.json() as Promise<VendorArticle[]>
        },
    })
}

export type VendorDuplicateCandidate = {
    id: string
    name: string
    accountNumber: string | null
    matchedOn: Array<'name' | 'similarName' | 'email' | 'vatId' | 'iban'>
}

export type VendorDuplicateProbe = {
    name?: string
    email?: string
    vatId?: string
    iban?: string
    excludeId?: string
}

/** Vendors of the tenant that look like the probed one: a hint before saving, never a block (AUT-1833, AUT-3707). */
export function useVendorDuplicates({ name, email, vatId, iban, excludeId }: VendorDuplicateProbe) {
    const probe = {
        name: name?.trim() || undefined,
        email: email?.trim() || undefined,
        vatId: vatId?.trim() || undefined,
        iban: iban?.trim() || undefined,
        excludeId,
    }
    return useQuery<VendorDuplicateCandidate[]>({
        queryKey: vendorKeys.duplicates(probe),
        enabled: Boolean(probe.name || probe.email || probe.vatId || probe.iban),
        staleTime: 0,
        queryFn: async () => {
            const res = await fetchWithAuth(`${VENDORS_API}/duplicates`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(probe),
            })
            if (!res.ok) throw new Error('Failed to check vendor duplicates')
            return res.json()
        },
    })
}

/** Who created the vendor and changed its master data (AUT-3726). IBAN and BIC come masked from the API. */
export function useVendorHistory(vendorId: string | null | undefined, options?: { fresh?: boolean }) {
    return useQuery({
        queryKey: vendorKeys.history(vendorId ?? ''),
        enabled: Boolean(vendorId),
        ...(options?.fresh ? { staleTime: 0, refetchOnMount: 'always' as const } : {}),
        queryFn: async () => {
            const res = await fetchWithAuth(`${VENDORS_API}/${vendorId}/bank-history`)
            if (!res.ok) {
                await throwHttpError(res, i18n.t('common:apiErrors.vendors.bankHistoryLoadFailed'))
            }
            return res.json() as Promise<VendorHistoryEntry[]>
        },
    })
}

const VENDOR_OPEN_ORDERS_PAGE_SIZE = 20

/** Open orders of a vendor at the caller's authorized sites, paged (AUT-1842). */
export function useVendorOpenOrders(
    vendorId: string,
    page: number,
    siteId: string | null,
    scope: 'open' | 'all' = 'open',
) {
    return useQuery({
        queryKey: vendorKeys.openOrders(vendorId, page, siteId, scope),
        enabled: Boolean(vendorId),
        placeholderData: keepPreviousData,
        queryFn: async () => {
            const params = new URLSearchParams({ page: String(page), limit: String(VENDOR_OPEN_ORDERS_PAGE_SIZE) })
            if (siteId) params.set('siteId', siteId)
            if (scope === 'all') params.set('status', 'all')
            const res = await fetchWithAuth(`${VENDORS_API}/${vendorId}/open-orders?${params}`)
            if (!res.ok) {
                await throwHttpError(res, i18n.t('finance:vendors.detail.ordersLoadFailed'))
            }
            return res.json() as Promise<VendorOpenOrders>
        },
    })
}
