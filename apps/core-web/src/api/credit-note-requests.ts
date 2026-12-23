import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { creditNoteKeys, type CreditNoteResponseDto } from '@/api/useCreditNotes'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'

export type CreditNoteRequest = components['schemas']['CreditNoteRequestResponseDto']
export type CreateCreditNoteRequest = components['schemas']['CreateCreditNoteRequestDto']
type OpenCreditNoteRequests = components['schemas']['OpenCreditNoteRequestsResponseDto']

const REQUESTS_API = '/api/credit-note-requests'
/** Under `creditNoteKeys.all`, so every credit note change refreshes the requests too. */
const openRequestsKey = () => [...creditNoteKeys.all, 'requests', 'open'] as const

async function postJson<T>(url: string, body: object, fallback: string): Promise<T> {
  const response = await fetchWithAuth(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) await throwHttpError(response, fallback)
  return response.json() as Promise<T>
}

/** Also after a failed decision: "already decided" means the list on screen is stale. */
function refresh(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: creditNoteKeys.all })
}

export function useOpenCreditNoteRequests(enabled: boolean) {
  return useQuery<OpenCreditNoteRequests>({
    queryKey: openRequestsKey(),
    enabled,
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth(REQUESTS_API)
      if (!response.ok) await throwHttpError(response, i18n.t('finance:creditNotes.requests.loadFailed'))
      return response.json() as Promise<OpenCreditNoteRequests>
    },
  })
}

export function useCreateCreditNoteRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['credit-note-requests', 'create'],
    mutationFn: ({ invoiceId, payload }: { invoiceId: string; payload: CreateCreditNoteRequest }) =>
      postJson<CreditNoteRequest>(`/api/invoices/${invoiceId}/credit-note-requests`, payload, 'Failed to request credit note'),
    onSuccess: () => refresh(queryClient),
  })
}

export function useConvertCreditNoteRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['credit-note-requests', 'convert'],
    mutationFn: (requestId: string) =>
      postJson<CreditNoteResponseDto>(`${REQUESTS_API}/${requestId}/convert`, {}, 'Failed to create the draft'),
    onSettled: () => refresh(queryClient),
  })
}

export function useRejectCreditNoteRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['credit-note-requests', 'reject'],
    mutationFn: ({ requestId, reason }: { requestId: string; reason: string }) =>
      postJson<CreditNoteRequest>(`${REQUESTS_API}/${requestId}/reject`, { reason }, 'Failed to reject the request'),
    onSettled: () => refresh(queryClient),
  })
}
