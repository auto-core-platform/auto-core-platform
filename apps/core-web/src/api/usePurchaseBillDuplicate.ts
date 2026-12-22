import { queryOptions, useQuery } from '@tanstack/react-query'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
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

/** Which bill is meant, apart from its date and amount. */
function billIdentity({ vendorId, vendorInvoiceNumber, excludeId }: DuplicateBillCheckInput) {
    const bill = new URLSearchParams({ vendorId, vendorInvoiceNumber: vendorInvoiceNumber.trim() })
    if (excludeId) bill.set('excludeId', excludeId)
    return bill.toString()
}

export function duplicateBillCheckQuery(input: DuplicateBillCheckInput) {
    const { invoiceDate, amount } = input
    const bill = billIdentity(input)
    const details = new URLSearchParams()
    if (invoiceDate) details.set('invoiceDate', invoiceDate)
    if (amount) details.set('amount', String(amount))
    const search = new URLSearchParams([...new URLSearchParams(bill), ...details]).toString()
    return queryOptions<DuplicateBillCheck>({
        queryKey: purchaseInvoiceKeys.duplicateCheck(bill, details.toString()),
        staleTime: 0,
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/purchase-invoices/duplicate-check?${search}`)
            if (!response.ok) return throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.checkNumberFailed'))
            return (await response.json()) as DuplicateBillCheck
        },
    })
}

/** Pause after the last change of date or amount before the bill is checked again. */
const DETAILS_DEBOUNCE_MS = 500

/**
 * The existing same or similar bill of this vendor, checked once the number field is left. Date and amount are
 * checked after a typing pause, and the last result stays until then; another vendor or number drops it.
 */
export function useDuplicateBillNumber(input: DuplicateBillCheckInput) {
    const bill = billIdentity(input)
    const options = duplicateBillCheckQuery({
        ...input,
        invoiceDate: useDebouncedValue(input.invoiceDate, DETAILS_DEBOUNCE_MS),
        amount: useDebouncedValue(input.amount, DETAILS_DEBOUNCE_MS),
    })
    return useQuery({
        ...options,
        enabled: Boolean(input.vendorId) && input.vendorInvoiceNumber.trim().length > 0,
        placeholderData: (previous, previousQuery) => (previousQuery?.queryKey.at(-2) === bill ? previous : undefined),
    })
}
