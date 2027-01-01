import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'

export type VendorCreditNote = components['schemas']['VendorCreditNoteResponseDto']
export type VendorCreditTaxCode = VendorCreditNote['tax_code']
export type VendorCreditCostType = VendorCreditNote['cost_type']

export type NewVendorCreditNote = {
    vendorId: string
    purchaseInvoiceId?: string
    creditNumber: string
    creditDate: string
    /** AUT-4613: omitted = default (credit date, or the first open day when that is locked). */
    postingDate?: string
    amount: number
    taxRate: number
    taxCode: VendorCreditTaxCode
    exportTaxRate?: number
    /** AUT-4885: null = default account; omitted = taken over from the bill. */
    costType?: VendorCreditCostType
    file: File
}

export type VendorCreditFilter = {
    vendorId?: string
    openOnly?: boolean
    /** Only notes that can settle this bill (same supplier and company). */
    forBillId?: string
    pageSize?: number
}

/** Under the purchase-bill prefix: offsets, their cancellation and new notes refresh bills and balances together. */
const creditKeys = {
    all: [...purchaseInvoiceKeys.all, 'vendor-credit-notes'] as const,
    list: (filter: VendorCreditFilter) => [...creditKeys.all, filter] as const,
    costType: (query: string) => [...creditKeys.all, 'cost-type-proposal', query] as const,
    expected: (vendorId?: string) => [...creditKeys.all, 'expected', vendorId ?? null] as const,
}

/** Supplier credit, a page at a time; `openTotal` covers all matching notes, not only the loaded ones. */
export function useVendorCreditNotes(filter: VendorCreditFilter, enabled = true) {
    return useInfiniteQuery({
        queryKey: creditKeys.list(filter),
        enabled,
        initialPageParam: 1,
        queryFn: async ({ pageParam }) => {
            const search = new URLSearchParams({ page: String(pageParam) })
            for (const [key, value] of Object.entries(filter)) {
                if (value) search.set(key, String(value))
            }
            const res = await fetchWithAuth(`/api/vendor-credit-notes?${search}`)
            if (!res.ok) await throwHttpError(res)
            return res.json() as Promise<components['schemas']['VendorCreditNoteListResponseDto']>
        },
        getNextPageParam: (last) => (last.meta.hasMore ? last.meta.page + 1 : undefined),
        select: ({ pages }) => ({
            notes: pages.flatMap((page) => page.data),
            openTotal: Number(pages[0].open_total),
        }),
    })
}

/** AUT-4594: bills with a complaint whose supplier credit has not arrived yet. */
export function useExpectedSupplierCredits(vendorId?: string) {
    return useQuery({
        queryKey: creditKeys.expected(vendorId),
        queryFn: async () => {
            const res = await fetchWithAuth(`/api/vendor-credit-notes/expected${vendorId ? `?vendorId=${encodeURIComponent(vendorId)}` : ''}`)
            if (!res.ok) await throwHttpError(res)
            return ((await res.json()) as components['schemas']['ExpectedSupplierCreditListDto']).data
        },
    })
}

type CreditTaxQuery = { taxCode: VendorCreditTaxCode; taxRate: number; exportTaxRate?: number }

/** AUT-4885: the cost type a credit for this bill takes over at this VAT rate. */
export function useVendorCreditCostTypeProposal(billId: string | undefined, { taxCode, taxRate, exportTaxRate }: CreditTaxQuery) {
    const search = new URLSearchParams({ purchaseInvoiceId: billId ?? '', taxCode, taxRate: String(taxRate) })
    if (exportTaxRate !== undefined) search.set('exportTaxRate', String(exportTaxRate))
    const query = search.toString()
    return useQuery({
        queryKey: creditKeys.costType(query),
        enabled: billId !== undefined,
        queryFn: async () => {
            const res = await fetchWithAuth(`/api/vendor-credit-notes/cost-type-proposal?${query}`)
            if (!res.ok) await throwHttpError(res)
            return res.json() as Promise<components['schemas']['VendorCreditCostTypeProposalDto']>
        },
    })
}

export function useSetVendorCreditCostType() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...creditKeys.all, 'cost-type'],
        mutationFn: async ({ id, costType }: { id: string; costType: VendorCreditCostType }) => {
            const res = await fetchWithAuth(`/api/vendor-credit-notes/${id}/cost-type`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ costType }),
            })
            if (!res.ok) await throwHttpError(res)
            return res.json() as Promise<VendorCreditNote>
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: creditKeys.all }),
    })
}

export function useCreateVendorCreditNote() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...creditKeys.all, 'create'],
        mutationFn: async ({ file, ...fields }: NewVendorCreditNote) => {
            const form = new FormData()
            for (const [key, value] of Object.entries(fields)) {
                if (value !== undefined) form.append(key, value === null ? '' : String(value))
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
