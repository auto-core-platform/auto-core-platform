import { keepPreviousData, type QueryClient, useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vendorKeys } from './vendors'

export type VendorPayables = components['schemas']['VendorPayablesDto']
export type VendorPayablesRow = components['schemas']['VendorPayablesRowDto']
export type VendorInvoiceRow = components['schemas']['VendorInvoiceRowDto']
export type VendorInvoicePage = components['schemas']['VendorInvoicePageDto']

/**
 * Bill create, post, pay, cancel or delete changes supplier balances and bill history:
 * refetch the detail header, the history pages and the list columns (AUT-1841).
 */
export function invalidateVendorPayables(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: [...vendorKeys.all, 'payables'] })
    queryClient.invalidateQueries({ queryKey: [...vendorKeys.all, 'invoices'] })
    queryClient.invalidateQueries({ queryKey: vendorKeys.payablesByVendor() })
}

/** Open and overdue amount of one supplier over all of its bills (AUT-1841). */
export function useVendorPayables(vendorId: string) {
    return useQuery({
        queryKey: vendorKeys.payables(vendorId),
        enabled: Boolean(vendorId),
        queryFn: async () => {
            const res = await fetchWithAuth(`/api/vendors/${vendorId}/payables`)
            if (!res.ok) await throwHttpError(res, i18n.t('common:apiErrors.vendors.payablesLoadFailed'))
            return res.json() as Promise<VendorPayables>
        },
    })
}

/** Paged bill history of one supplier. */
export function useVendorInvoices(vendorId: string, params: { page: number; pageSize: number; openOnly: boolean }) {
    return useQuery({
        queryKey: vendorKeys.invoices(vendorId, params),
        enabled: Boolean(vendorId),
        placeholderData: keepPreviousData,
        queryFn: async () => {
            const search = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) })
            if (params.openOnly) search.set('openOnly', 'true')
            const res = await fetchWithAuth(`/api/vendors/${vendorId}/invoices?${search}`)
            if (!res.ok) await throwHttpError(res, i18n.t('common:apiErrors.vendors.invoicesLoadFailed'))
            return res.json() as Promise<VendorInvoicePage>
        },
    })
}

/** Suppliers with an open amount, for the optional list columns. */
export function useVendorPayablesByVendor() {
    return useQuery({
        queryKey: vendorKeys.payablesByVendor(),
        queryFn: async () => {
            const res = await fetchWithAuth('/api/vendors/payables')
            if (!res.ok) await throwHttpError(res, i18n.t('common:apiErrors.vendors.payablesLoadFailed'))
            const rows = (await res.json()) as VendorPayablesRow[]
            return new Map(rows.map((row) => [row.vendor_id, row]))
        },
    })
}
