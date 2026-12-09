import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'

/** Same root as `purchaseInvoiceKeys.all`: an upload refreshes the bill detail and lists. */
const PURCHASE_INVOICES_ROOT = ['purchase-invoices'] as const

type PurchaseInvoiceDocumentInfo = {
    filename: string
    contentType: string
    sizeBytes: number
    uploadedAt: string
}

function documentUrl(invoiceId: string): string {
    return `/api/purchase-invoices/${invoiceId}/document`
}

/** Attaches or replaces the original supplier document of a draft bill. */
export function useUploadPurchaseInvoiceDocument(invoiceId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...PURCHASE_INVOICES_ROOT, 'document-upload', invoiceId],
        mutationFn: async (file: File): Promise<PurchaseInvoiceDocumentInfo> => {
            const form = new FormData()
            form.append('file', file, file.name)
            const response = await fetchWithAuth(documentUrl(invoiceId), { method: 'POST', body: form })
            if (!response.ok) await throwHttpError(response)
            return response.json()
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: PURCHASE_INVOICES_ROOT }),
    })
}

/** The stored file as a Blob; `version` (the upload time) refreshes it after a replacement. */
export function usePurchaseInvoiceDocumentBlob(invoiceId: string, version: string | undefined) {
    return useQuery<Blob>({
        queryKey: [...PURCHASE_INVOICES_ROOT, 'detail', invoiceId, 'document', version],
        enabled: Boolean(version),
        staleTime: Infinity,
        queryFn: async () => {
            const response = await fetchWithAuth(documentUrl(invoiceId), { cache: 'no-store' })
            if (!response.ok) await throwHttpError(response)
            return response.blob()
        },
    })
}
