import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import {
  downloadPdfFromGetUrl,
  generateAndDownloadPdfBlob,
} from '@/lib/async-pdf'
import { fetchWithAuth } from './client'
import { refreshReceivables } from '@/api/receivables-refresh'
import { SALES_ORDERS_ROOT } from '@/features/realtime/realtime-query-roots'
import { invoiceKeys } from './sales'
import { workshopKeys } from './workshop'
import { throwHttpError } from '@/lib/error-utils'
import type { CursorListQueryParams } from './cursor-list'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'

export type CreditNoteResponseDto = components['schemas']['CreditNoteResponseDto']
export type CreateCreditNoteDto = components['schemas']['CreateCreditNoteDto']
export type UpdateCreditNoteDto = components['schemas']['UpdateCreditNoteDto']
export type FinalizeCreditNoteDto = components['schemas']['FinalizeCreditNoteDto']
export type VoidCreditNoteDto = components['schemas']['VoidCreditNoteDto']
export type CreditNoteReversalStateDto = components['schemas']['CreditNoteReversalStateDto']
export type ReverseCreditNoteDto = components['schemas']['ReverseCreditNoteDto']
export type CreditNoteStockReturnsResponseDto = components['schemas']['CreditNoteStockReturnsResponseDto']
export type InvoiceCreditContextResponseDto =
  components['schemas']['InvoiceCreditContextResponseDto']

const CREDIT_NOTES_API = '/api/credit-notes'

export const creditNoteKeys = {
  all: ['credit-notes'] as const,
  lists: () => [...creditNoteKeys.all, 'list'] as const,
  list: (params: CreditNotesListParams = {}) =>
    [...creditNoteKeys.lists(), params] as const,
  /** Cursor chain, separate from the offset list so a page refresh never restarts the other mode. */
  cursorLists: () => [...creditNoteKeys.all, 'cursor'] as const,
  cursorList: (params: CursorListQueryParams) =>
    [...creditNoteKeys.cursorLists(), params] as const,
  cappedCount: (filters: CursorListQueryParams) =>
    [...creditNoteKeys.all, 'capped-count', filters] as const,
  draftCount: (digest: string | undefined) => [...creditNoteKeys.all, 'draft-count', digest] as const,
  detail: (id: string) => [...creditNoteKeys.all, 'detail', id] as const,
  reversal: (id: string) => [...creditNoteKeys.detail(id), 'reversal'] as const,
  stockReturns: (id: string) => [...creditNoteKeys.all, 'stock-returns', id] as const,
  invoiceContext: (invoiceId: string) =>
    [...creditNoteKeys.all, 'invoice-context', invoiceId] as const,
}

export interface CreditNotesListParams {
  page?: number
  limit?: number
  search?: string
  originalInvoiceId?: string
  status?: string
}

export interface CreditNotesListResponse {
  data: CreditNoteResponseDto[]
  meta: {
    total: number
    page: number
    pageSize: number
    pageCount: number
  }
}

async function parseError(response: Response, fallback: string) {
  await throwHttpError(response, fallback)
}

export function useCreditNotes(
  params: CreditNotesListParams = {},
  /** Offset fallback under the scope gate. Cursor mode leaves this idle. */
  options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string },
) {
  const scopeDigest = options?.scopeDigest
  return useQuery<CreditNotesListResponse>({
    queryKey: scopedOffsetKey(creditNoteKeys.list(params), scopeDigest),
    enabled: options?.enabled ?? true,
    ...(options?.fresh ? { staleTime: 0 } : {}),
    placeholderData: keepPreviousData,
    queryFn: () => readScopedOffset(scopeDigest, () => readOffsetPage(options?.offsetEpisodeKey, params.page, async () => {
      const searchParams = new URLSearchParams()
      if (params.page) searchParams.set('page', String(params.page))
      if (params.limit) searchParams.set('limit', String(params.limit))
      if (params.search) searchParams.set('search', params.search)
      if (params.status) searchParams.set('status', params.status)
      if (params.originalInvoiceId) {
        searchParams.set('originalInvoiceId', params.originalInvoiceId)
      }

      const response = await fetchWithAuth(
        `${CREDIT_NOTES_API}?${searchParams.toString()}`,
      )
      if (!response.ok) {
        await parseError(response, 'Failed to fetch credit notes')
      }
      return response.json() as Promise<CreditNotesListResponse>
    })),
  })
}

export function creditNoteDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: creditNoteKeys.detail(id),
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`${CREDIT_NOTES_API}/${id}`, { signal })
      if (!response.ok) {
        await parseError(response, 'Failed to fetch credit note')
      }
      return response.json() as Promise<CreditNoteResponseDto>
    },
    enabled: Boolean(id),
  })
}

export function useCreditNote(id: string) {
  return useQuery(creditNoteDetailQueryOptions(id))
}

export function useInvoiceCreditContext(invoiceId: string) {
  return useQuery<InvoiceCreditContextResponseDto>({
    queryKey: creditNoteKeys.invoiceContext(invoiceId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/invoices/${invoiceId}/credit-notes`,
      )
      if (!response.ok) {
        await parseError(response, 'Failed to fetch invoice credit context')
      }
      return response.json() as Promise<InvoiceCreditContextResponseDto>
    },
    enabled: Boolean(invoiceId),
  })
}

/** Read-only proposal: one total discount spread over the invoice lines. */
export async function fetchCreditDiscountProposal(
  invoiceId: string,
  payload: components['schemas']['DistributeCreditDiscountDto'],
) {
  const response = await fetchWithAuth(`/api/invoices/${invoiceId}/credit-notes/distribution`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    await parseError(response, 'Failed to distribute the discount')
  }
  return response.json() as Promise<components['schemas']['CreditDiscountDistributionResponseDto']>
}

export function useCreateCreditNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      invoiceId,
      payload,
    }: {
      invoiceId: string
      payload: CreateCreditNoteDto
    }) => {
      const response = await fetchWithAuth(
        `/api/invoices/${invoiceId}/credit-notes`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      if (!response.ok) {
        await parseError(response, 'Failed to create credit note')
      }
      return response.json() as Promise<CreditNoteResponseDto>
    },
    onSuccess: (creditNote) => {
      queryClient.invalidateQueries({ queryKey: creditNoteKeys.all })
      queryClient.invalidateQueries({
        queryKey: creditNoteKeys.invoiceContext(creditNote.originalInvoiceId),
      })
      queryClient.invalidateQueries({
        queryKey: invoiceKeys.detail(creditNote.originalInvoiceId),
      })
    },
  })
}

export function useUpdateCreditNoteDraft() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      payload,
      signal,
    }: {
      id: string
      payload: UpdateCreditNoteDto
      signal?: AbortSignal
    }) => {
      const response = await fetchWithAuth(`${CREDIT_NOTES_API}/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      })
      if (!response.ok) {
        await parseError(response, 'Failed to update credit note')
      }
      return response.json() as Promise<CreditNoteResponseDto>
    },
    onSuccess: (creditNote) => {
      queryClient.setQueryData(creditNoteKeys.detail(creditNote.id), creditNote)
      queryClient.invalidateQueries({ queryKey: creditNoteKeys.list() })
      queryClient.invalidateQueries({
        queryKey: creditNoteKeys.invoiceContext(creditNote.originalInvoiceId),
      })
    },
  })
}

/**
 * After every answer, also a refusal or a lost one: the note may have changed. AUT-4049: a full credit reopens the
 * workshop order behind the invoice. AUT-4541: a billing error opens or closes the deliveries of a collective invoice.
 */
function refreshAfterCreditNoteChange(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: creditNoteKeys.all })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.all })
  refreshReceivables(queryClient)
  void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
  void queryClient.invalidateQueries({ queryKey: SALES_ORDERS_ROOT })
}

export function useFinalizeCreditNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string
      payload: FinalizeCreditNoteDto
    }) => {
      const response = await fetchWithAuth(`${CREDIT_NOTES_API}/${id}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await parseError(response, 'Failed to finalize credit note')
      }
      return response.json() as Promise<CreditNoteResponseDto>
    },
    onSuccess: (creditNote) => {
      queryClient.setQueryData(creditNoteKeys.detail(creditNote.id), creditNote)
    },
    onSettled: () => refreshAfterCreditNoteChange(queryClient),
  })
}

export function useVoidCreditNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string
      payload: VoidCreditNoteDto
    }) => {
      const response = await fetchWithAuth(`${CREDIT_NOTES_API}/${id}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await parseError(response, 'Failed to void credit note')
      }
      return response.json() as Promise<CreditNoteResponseDto>
    },
    onSuccess: (creditNote) => {
      queryClient.setQueryData(creditNoteKeys.detail(creditNote.id), creditNote)
      queryClient.invalidateQueries({ queryKey: creditNoteKeys.all })
      queryClient.invalidateQueries({
        queryKey: creditNoteKeys.invoiceContext(creditNote.originalInvoiceId),
      })
    },
  })
}

export function useCreditNoteReversalState(id: string, enabled: boolean) {
  return useQuery<CreditNoteReversalStateDto>({
    queryKey: creditNoteKeys.reversal(id),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(`${CREDIT_NOTES_API}/${id}/reversal`)
      if (!response.ok) {
        await parseError(response, 'Failed to load credit note reversal')
      }
      return response.json() as Promise<CreditNoteReversalStateDto>
    },
  })
}

/** AUT-2954: creates the "Storno der Gutschrift"; balances, lists and the workshop order change with it. */
export function useReverseCreditNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['finance.credit-note.reverse'],
    mutationFn: async ({ id, payload }: { id: string; payload: ReverseCreditNoteDto }) => {
      const response = await fetchWithAuth(`${CREDIT_NOTES_API}/${id}/reversal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await parseError(response, 'Failed to reverse credit note')
      }
      return response.json() as Promise<CreditNoteResponseDto>
    },
    onSuccess: (creditNote) => {
      queryClient.setQueryData(creditNoteKeys.detail(creditNote.id), creditNote)
    },
    onSettled: () => refreshAfterCreditNoteChange(queryClient),
  })
}

export function downloadCreditNoteReversalPdf(creditNoteId: string): Promise<Blob> {
  return downloadPdfFromGetUrl(`${CREDIT_NOTES_API}/${creditNoteId}/reversal/pdf`, { poll: false })
}

export async function fetchCreditNotePdfGenerationError(
  creditNoteId: string,
): Promise<string | null> {
  const response = await fetchWithAuth(`${CREDIT_NOTES_API}/${creditNoteId}`)
  if (!response.ok) {
    return null
  }
  const creditNote = (await response.json()) as CreditNoteResponseDto
  return creditNote.pdfGenerationError ?? null
}

export async function downloadCreditNotePdf(
  creditNoteId: string,
  options?: { poll?: boolean },
): Promise<Blob> {
  return downloadPdfFromGetUrl(`${CREDIT_NOTES_API}/${creditNoteId}/pdf`, {
    poll: options?.poll,
    pollOptions: options?.poll
      ? {
          checkGenerationFailed: () =>
            fetchCreditNotePdfGenerationError(creditNoteId),
        }
      : undefined,
  })
}

export async function generateAndDownloadCreditNotePdf(
  creditNoteId: string,
  options?: {
    onPoll?: (attempt: number) => void
    signal?: AbortSignal
  },
): Promise<Blob> {
  return generateAndDownloadPdfBlob({
    postUrl: `${CREDIT_NOTES_API}/${creditNoteId}/pdf`,
    getUrl: `${CREDIT_NOTES_API}/${creditNoteId}/pdf`,
    checkGenerationFailed: () => fetchCreditNotePdfGenerationError(creditNoteId),
    errorFallbackMessage: 'Failed to generate credit note PDF',
    ...options,
  })
}

/** How much of each credited stock item is back in stock (AUT-2949). */
export function useCreditNoteStockReturns(id: string) {
  return useQuery<CreditNoteStockReturnsResponseDto>({
    queryKey: creditNoteKeys.stockReturns(id),
    enabled: Boolean(id),
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth(`${CREDIT_NOTES_API}/${id}/stock-returns`)
      if (!response.ok) {
        await parseError(response, 'Failed to fetch stock return state')
      }
      return response.json()
    },
  })
}
