import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'

/** Same root as `purchaseInvoiceKeys.all`: an upload refreshes the bill detail and lists. */
const PURCHASE_INVOICES_ROOT = ['purchase-invoices'] as const

const documentKeys = {
    detail: (invoiceId: string) => [...PURCHASE_INVOICES_ROOT, 'detail', invoiceId] as const,
    lists: () => [...PURCHASE_INVOICES_ROOT, 'list'] as const,
    upload: (invoiceId: string) => [...PURCHASE_INVOICES_ROOT, 'document-upload', invoiceId] as const,
    file: (invoiceId: string, version: string | undefined) =>
        [...documentKeys.detail(invoiceId), 'document', version] as const,
}

type PurchaseInvoiceDocumentInfo = {
    filename: string
    contentType: string
    sizeBytes: number
    uploadedAt: string
}

function documentUrl(invoiceId: string): string {
    return `/api/purchase-invoices/${invoiceId}/document`
}

/** One `file` part per page, in page order. */
function documentForm(files: File[]): FormData {
    const form = new FormData()
    for (const file of files) form.append('file', file, file.name)
    return form
}

/** Uploads the file of a bill that was just created (no cache to refresh yet). */
export async function uploadNewPurchaseInvoiceDocument(invoiceId: string, files: File[]): Promise<void> {
    const response = await fetchWithAuth(documentUrl(invoiceId), { method: 'POST', body: documentForm(files) })
    if (!response.ok) await throwHttpError(response)
}

/** Attaches or replaces the original supplier document of a draft bill. */
export function useUploadPurchaseInvoiceDocument(invoiceId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: documentKeys.upload(invoiceId),
        mutationFn: async (files: File[]): Promise<PurchaseInvoiceDocumentInfo> => {
            const response = await fetchWithAuth(documentUrl(invoiceId), { method: 'POST', body: documentForm(files) })
            if (!response.ok) await throwHttpError(response)
            return response.json()
        },
        // Detail and lists only: the old file blob stays cached under its own upload-time key until it is replaced.
        onSuccess: () =>
            Promise.all([
                queryClient.invalidateQueries({ queryKey: documentKeys.detail(invoiceId), exact: true }),
                queryClient.invalidateQueries({ queryKey: documentKeys.lists() }),
            ]),
    })
}

/** The stored file as a Blob; `version` (the upload time) refreshes it after a replacement. */
export function usePurchaseInvoiceDocumentBlob(invoiceId: string, version: string | undefined) {
    return useQuery<Blob>({
        queryKey: documentKeys.file(invoiceId, version),
        enabled: Boolean(version),
        staleTime: Infinity,
        queryFn: async () => {
            const response = await fetchWithAuth(documentUrl(invoiceId), { cache: 'no-store' })
            if (!response.ok) await throwHttpError(response)
            return response.blob()
        },
    })
}
