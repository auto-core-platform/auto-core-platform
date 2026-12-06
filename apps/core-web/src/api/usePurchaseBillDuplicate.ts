import { useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'

export interface DuplicateBillMatch {
    id: string
    vendorInvoiceNumber: string
}

/** The existing bill of this vendor with the same bill number, checked when the number field is left. */
export function useDuplicateBillNumber(vendorId: string, vendorInvoiceNumber: string, excludeId?: string) {
    const number = vendorInvoiceNumber.trim()
    return useQuery<DuplicateBillMatch | null>({
        queryKey: [...purchaseInvoiceKeys.all, 'duplicate-check', vendorId, number, excludeId ?? null],
        enabled: Boolean(vendorId) && number.length > 0,
        staleTime: 0,
        queryFn: async () => {
            const params = new URLSearchParams({ vendorId, vendorInvoiceNumber: number })
            if (excludeId) params.set('excludeId', excludeId)
            const response = await fetchWithAuth(`/api/purchase-invoices/duplicate-check?${params.toString()}`)
            if (!response.ok) return throwHttpError(response, i18n.t('common:apiErrors.purchaseInvoices.checkNumberFailed'))
            const body = (await response.json()) as { duplicate: DuplicateBillMatch | null }
            return body.duplicate
        },
    })
}
