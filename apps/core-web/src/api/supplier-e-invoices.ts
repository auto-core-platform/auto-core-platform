import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

/** AUT-4302: received supplier e-invoices and the bill drafts made from them. */
const BASE = '/api/supplier-e-invoices'
const PAGE_SIZE = 50

type Schemas = components['schemas']

export type SupplierEInvoiceFinding = Schemas['SupplierEInvoiceFindingDto']
export type SupplierEInvoiceFindingCode = SupplierEInvoiceFinding['code']
export type SupplierEInvoiceDetail = Schemas['SupplierEInvoiceReceiptDto']
export type SupplierEInvoiceConfirmCode = SupplierEInvoiceDetail['draftConfirmations'][number]
/** A bill of the same supplier with the number of the file. */
export type SupplierEInvoiceExistingBill = Schemas['SupplierEInvoiceExistingBillDto']
export type SupplierEInvoiceListItem = Schemas['SupplierEInvoiceListItemDto']
export type SupplierEInvoiceUploadResult = Schemas['SupplierEInvoiceUploadResultDto']
/** What the file says about one bill line, next to our order. */
export type SupplierEInvoiceComparisonLine = Schemas['SupplierEInvoiceComparisonLineDto']
export type SupplierEInvoiceLineReason = NonNullable<SupplierEInvoiceComparisonLine['reason']>
type DraftBody = Schemas['CreateSupplierEInvoiceDraftDto']
type AttachBody = Schemas['AttachSupplierEInvoiceDto']
type BillReference = Schemas['SupplierEInvoiceBillRefDto']

/** Same root as `purchaseInvoiceKeys.all`: a deleted, returned or cancelled bill frees its file again. */
const PURCHASE_INVOICES_ROOT = ['purchase-invoices'] as const

export const supplierEInvoiceKeys = {
  all: [...PURCHASE_INVOICES_ROOT, 'supplier-e-invoices'] as const,
  list: () => [...supplierEInvoiceKeys.all, 'list'] as const,
  detail: (id: string, vendorId?: string) => [...supplierEInvoiceKeys.all, 'detail', id, vendorId ?? null] as const,
  comparison: (id: string) => [...supplierEInvoiceKeys.all, 'comparison', id] as const,
}

/** Takes the request, not a path: `check-api-routes.ts` reads the route at each `fetchWithAuth` call. */
async function readJson<T>(request: Promise<Response>): Promise<T> {
  const response = await request
  if (!response.ok) await throwHttpError(response)
  return response.json() as Promise<T>
}

const jsonPost = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** Files without an active bill, newest first. */
export function useSupplierEInvoicesToReview() {
  return useInfiniteQuery({
    queryKey: supplierEInvoiceKeys.list(),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) })
      if (pageParam) params.set('cursor', pageParam)
      return readJson<Schemas['SupplierEInvoiceListDto']>(fetchWithAuth(`${BASE}?${params.toString()}`))
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

/** `vendorId` asks for the warnings and confirmations of another supplier than the suggested one. */
export function useSupplierEInvoice(id: string | null | undefined, vendorId?: string) {
  return useQuery({
    queryKey: supplierEInvoiceKeys.detail(id ?? '', vendorId),
    enabled: Boolean(id),
    retry: false,
    // Another supplier changes only the warnings: the open dialog keeps the file on screen meanwhile.
    placeholderData: (previous?: SupplierEInvoiceDetail) => (previous?.id === id ? previous : undefined),
    queryFn: () =>
      readJson<SupplierEInvoiceDetail>(
        fetchWithAuth(`${BASE}/${id}${vendorId ? `?vendorId=${encodeURIComponent(vendorId)}` : ''}`),
      ),
  })
}

export function useSupplierEInvoiceComparison(id: string | null | undefined) {
  return useQuery({
    queryKey: supplierEInvoiceKeys.comparison(id ?? ''),
    enabled: Boolean(id),
    retry: false,
    queryFn: async () =>
      (await readJson<Schemas['SupplierEInvoiceComparisonDto']>(fetchWithAuth(`${BASE}/${id}/comparison`))).lines,
  })
}

/** Refreshes the bills and, by the shared key root, the received files. */
function useRefreshBills() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: PURCHASE_INVOICES_ROOT })
}

/** One file per request, so every file gets its own result. */
export function useUploadSupplierEInvoice() {
  const refresh = useRefreshBills()
  return useMutation({
    mutationKey: [...supplierEInvoiceKeys.all, 'upload'],
    mutationFn: async ({ legalEntityId, file }: { legalEntityId: string; file: File }) => {
      const form = new FormData()
      form.append('legalEntityId', legalEntityId)
      form.append('files', file, file.name)
      const { results } = await readJson<Schemas['SupplierEInvoiceUploadResponseDto']>(
        fetchWithAuth(BASE, {
          method: 'POST',
          body: form,
        }),
      )
      return results[0]
    },
    // Not awaited: the next file of the row must not wait for the lists.
    onSuccess: () => void refresh(),
  })
}

export function useRecheckSupplierEInvoice() {
  const refresh = useRefreshBills()
  return useMutation({
    mutationKey: [...supplierEInvoiceKeys.all, 'recheck'],
    mutationFn: (id: string) =>
      readJson<SupplierEInvoiceDetail>(fetchWithAuth(`${BASE}/${id}/validate`, { method: 'POST' })),
    onSuccess: () => refresh(),
  })
}

export function useCreateSupplierEInvoiceDraft() {
  const refresh = useRefreshBills()
  return useMutation({
    mutationKey: [...supplierEInvoiceKeys.all, 'create-draft'],
    mutationFn: ({ id, ...body }: { id: string } & DraftBody) =>
      readJson<BillReference>(fetchWithAuth(`${BASE}/${id}/draft`, jsonPost(body))),
    onSuccess: () => void refresh(),
  })
}

export function useAttachSupplierEInvoice() {
  const refresh = useRefreshBills()
  return useMutation({
    mutationKey: [...supplierEInvoiceKeys.all, 'attach'],
    mutationFn: ({ id, ...body }: { id: string } & AttachBody) =>
      readJson<BillReference>(fetchWithAuth(`${BASE}/${id}/attach`, jsonPost(body))),
    onSuccess: () => void refresh(),
  })
}

export type SupplierEInvoiceFile = 'original' | 'xml'

export async function fetchSupplierEInvoiceFile(id: string, file: SupplierEInvoiceFile): Promise<Blob> {
  const response = await fetchWithAuth(`${BASE}/${id}/${file}`, { cache: 'no-store' })
  if (!response.ok) await throwHttpError(response)
  return response.blob()
}
