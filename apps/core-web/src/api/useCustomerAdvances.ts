import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { receivablesKeys } from './receivables'
import { postTransfer, useRefreshInvoice } from './useTransferPayments'

export type CustomerAdvance = components['schemas']['CustomerAdvanceDto']
export type AdvanceCandidate = components['schemas']['AdvanceCandidateDto']

export function useOpenCustomerAdvances() {
  return useQuery({
    queryKey: receivablesKeys.openAdvances(),
    refetchOnMount: 'always',
    queryFn: async () => {
      const response = await fetchWithAuth('/api/finance/receivables/advances')
      if (!response.ok) await throwHttpError(response, i18n.t('finance:receivables.advances.failed'))
      return ((await response.json()) as components['schemas']['CustomerAdvancesDto']).items
    },
  })
}

export function usePayBackCustomerAdvance() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...receivablesKeys.openAdvances(), 'pay-back'],
    mutationFn: async ({ id, reference }: { id: string; reference: string }) => {
      const response = await fetchWithAuth(`/api/finance/receivables/advances/${id}/pay-back`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference }),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('finance:receivables.advances.payBackFailed'))
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: receivablesKeys.all }),
  })
}

/** Credit without an invoice of the invoice's customer. */
export function useAdvanceCandidates(invoiceId: string, enabled: boolean) {
  return useQuery({
    queryKey: receivablesKeys.advanceCandidates(invoiceId),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/invoices/${invoiceId}/customer-advances`)
      if (!response.ok) await throwHttpError(response)
      return ((await response.json()) as components['schemas']['AdvanceCandidatesDto']).items
    },
  })
}

export function useOffsetCustomerAdvance(invoiceId: string) {
  const keyRef = useRef(generateId())
  const refresh = useRefreshInvoice(invoiceId)
  return useMutation({
    mutationKey: [...receivablesKeys.openAdvances(), 'offset'],
    mutationFn: (input: { advanceId: string; bookingDate: string; amount: string }) =>
      postTransfer(`/api/invoices/${invoiceId}/customer-advances/${input.advanceId}/offset`, {
        idempotencyKey: keyRef.current,
        bookingDate: input.bookingDate,
        amount: input.amount,
      }),
    onSuccess: () => {
      keyRef.current = generateId()
      refresh()
    },
  })
}
