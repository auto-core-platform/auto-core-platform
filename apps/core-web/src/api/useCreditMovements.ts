import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { fetchWithAuth } from '@/api/client'
import { receivablesKeys } from '@/api/receivables'
import { invoiceKeys } from '@/api/sales'
import { invoiceSettlementKeys } from '@/api/useInvoiceSettlement'
import { postTransfer } from '@/api/useTransferPayments'
import { generateId } from '@/lib/id'

export type CreditOffsetCandidate = {
  invoiceId: string
  invoiceNumber: string | null
  dueDate: string | null
  outstanding: string
  suggestedAmount: string
}

function useRefreshCredit(invoiceId: string) {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
    void queryClient.invalidateQueries({ queryKey: invoiceSettlementKeys.detail(invoiceId) })
    void queryClient.invalidateQueries({ queryKey: receivablesKeys.all })
  }
}

/** Open invoices of the same customer that can take the credit of this invoice. */
export function useCreditOffsetCandidates(invoiceId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...invoiceSettlementKeys.detail(invoiceId), 'credit-offset-candidates'],
    enabled,
    queryFn: async (): Promise<CreditOffsetCandidate[]> => {
      const response = await fetchWithAuth(`/api/invoices/${invoiceId}/credit-offset-candidates`, {
        credentials: 'include',
      })
      if (!response.ok) throw new Error('Failed to load credit offset candidates')
      return (await response.json()) as CreditOffsetCandidate[]
    },
  })
}

/** Payout of customer credit; one idempotency key per attempt, renewed after success (AUT-2945). */
export function usePayoutCredit(invoiceId: string) {
  const keyRef = useRef(generateId())
  const refresh = useRefreshCredit(invoiceId)
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'credit', 'payout'],
    mutationFn: (input: { bookingDate: string; amount: string; reference: string }) =>
      postTransfer(`/api/invoices/${invoiceId}/credit-payouts`, { idempotencyKey: keyRef.current, ...input }),
    onSuccess: () => {
      keyRef.current = generateId()
      refresh()
    },
  })
}

export function useOffsetCredit(invoiceId: string) {
  const keyRef = useRef(generateId())
  const refresh = useRefreshCredit(invoiceId)
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'credit', 'offset'],
    mutationFn: (input: { bookingDate: string; amount: string; targetInvoiceId: string }) =>
      postTransfer(`/api/invoices/${invoiceId}/credit-offsets`, { idempotencyKey: keyRef.current, ...input }),
    onSuccess: () => {
      keyRef.current = generateId()
      refresh()
    },
  })
}

export function useReverseCreditMovement(invoiceId: string) {
  const refresh = useRefreshCredit(invoiceId)
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'credit', 'reverse'],
    mutationFn: (input: { paymentId: string; reason: string }) =>
      postTransfer(`/api/invoices/${invoiceId}/credit-movements/${input.paymentId}/reverse`, {
        reason: input.reason,
      }),
    onSuccess: refresh,
  })
}
