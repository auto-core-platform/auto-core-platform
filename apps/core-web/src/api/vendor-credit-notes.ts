import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'

export type VendorCreditNote = components['schemas']['VendorCreditNoteResponseDto']
export type VendorCreditTaxCode = VendorCreditNote['tax_code']

export type NewVendorCreditNote = {
    vendorId: string
    purchaseInvoiceId?: string
    creditNumber: string
    creditDate: string
    amount: number
    taxRate: number
    taxCode: VendorCreditTaxCode
    file: File
}

/** Under the purchase-bill prefix: offsets, their cancellation and new notes refresh bills and balances together. */
const creditKeys = {
    all: [...purchaseInvoiceKeys.all, 'vendor-credit-notes'] as const,
    list: (vendorId: string | undefined, openOnly: boolean) => [...creditKeys.all, vendorId ?? '', openOnly] as const,
}

export function useVendorCreditNotes(vendorId: string | undefined, openOnly: boolean, enabled = true) {
    return useQuery({
        queryKey: creditKeys.list(vendorId, openOnly),
        enabled,
        queryFn: async () => {
            const search = new URLSearchParams()
            if (vendorId) search.set('vendorId', vendorId)
            if (openOnly) search.set('openOnly', 'true')
            const res = await fetchWithAuth(`/api/vendor-credit-notes?${search}`)
            if (!res.ok) await throwHttpError(res)
            return res.json() as Promise<VendorCreditNote[]>
        },
    })
}

export function useCreateVendorCreditNote() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...creditKeys.all, 'create'],
        mutationFn: async ({ file, ...fields }: NewVendorCreditNote) => {
            const form = new FormData()
            for (const [key, value] of Object.entries(fields)) {
                if (value !== undefined) form.append(key, String(value))
            }
            form.append('file', file, file.name)
            const res = await fetchWithAuth('/api/vendor-credit-notes', { method: 'POST', body: form })
            if (!res.ok) await throwHttpError(res)
            return res.json() as Promise<VendorCreditNote>
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all }),
    })
}

export function useOffsetVendorCreditNote() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...creditKeys.all, 'offset'],
        mutationFn: async ({ id, ...body }: { id: string; purchaseInvoiceId: string; amount: number }) => {
            const res = await fetchWithAuth(`/api/vendor-credit-notes/${id}/offsets`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            if (!res.ok) await throwHttpError(res)
            return res.json() as Promise<VendorCreditNote>
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all }),
    })
}

/** Saves the stored document of a credit note through a temporary download link. */
export async function downloadVendorCreditDocument(note: Pick<VendorCreditNote, 'id' | 'document_filename'>): Promise<void> {
    const res = await fetchWithAuth(`/api/vendor-credit-notes/${note.id}/document`, { cache: 'no-store' })
    if (!res.ok) await throwHttpError(res)
    const url = URL.createObjectURL(await res.blob())
    const link = document.createElement('a')
    link.href = url
    link.download = note.document_filename
    link.click()
    URL.revokeObjectURL(url)
}
