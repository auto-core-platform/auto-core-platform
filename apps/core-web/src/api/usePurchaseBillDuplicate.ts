import { queryOptions, useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'

export interface DuplicateBillMatch {
    id: string
    vendorInvoiceNumber: string
}

/** A bill that looks like the one being entered: separators aside the same number, or same date and amount. */
export interface SimilarBillMatch extends DuplicateBillMatch {
    invoiceDate: string
    totalAmount: number
}

export interface DuplicateBillCheck {
    duplicate: DuplicateBillMatch | null
    similar: SimilarBillMatch | null
}

export interface DuplicateBillCheckInput {
    vendorId: string
    vendorInvoiceNumber: string
    excludeId?: string
    invoiceDate?: string
    amount?: number | null
}

export function duplicateBillCheckQuery({ vendorId, vendorInvoiceNumber, excludeId, invoiceDate, amount }: DuplicateBillCheckInput) {
    const number = vendorInvoiceNumber.trim()
    const params = new URLSearchParams({ vendorId, vendorInvoiceNumber: number })
    if (excludeId) params.set('excludeId', excludeId)
    if (invoiceDate) params.set('invoiceDate', invoiceDate)
    if (amount) params.set('amount', String(amount))
    return queryOptions<DuplicateBillCheck>({
        queryKey: purchaseInvoiceKeys.duplicateCheck(params.toString()),
        staleTime: 0,
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/purchase-invoices/duplicate-check?${params.toString()}`)
            if (!response.ok) return throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.checkNumberFailed'))
            return (await response.json()) as DuplicateBillCheck
        },
    })
}

/** The existing same or similar bill of this vendor, checked once the number field is left. */
export function useDuplicateBillNumber(input: DuplicateBillCheckInput) {
    return useQuery({
        ...duplicateBillCheckQuery(input),
        enabled: Boolean(input.vendorId) && input.vendorInvoiceNumber.trim().length > 0,
    })
}
