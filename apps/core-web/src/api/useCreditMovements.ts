import { useMutation, useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { invoiceKeys } from '@/api/sales'
import { invoiceSettlementKeys } from '@/api/useInvoiceSettlement'
import { postTransfer, useRefreshInvoice } from '@/api/useTransferPayments'
import { generateId } from '@/lib/id'

export type CreditOffsetCandidate = {
  invoiceId: string
  invoiceNumber: string | null
  dueDate: string | null
  outstanding: string
  suggestedAmount: string
}

/** Open invoices of the same customer that can take the credit of this invoice. */
export function useCreditOffsetCandidates(invoiceId: string, enabled: boolean) {
  return useQuery({
    queryKey: invoiceSettlementKeys.creditOffsetCandidates(invoiceId),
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

export type PayoutWay = 'BANK_TRANSFER' | 'CASH' | 'CARD'
export type CreditPayoutOptions = components['schemas']['CreditPayoutOptionsDto']

/** What "register" means at this site and how the customer paid (AUT-4490). */
export function useCreditPayoutOptions(invoiceId: string, enabled: boolean) {
  return useQuery({
    queryKey: invoiceSettlementKeys.creditPayoutOptions(invoiceId),
    enabled,
    queryFn: async (): Promise<CreditPayoutOptions> => {
      const response = await fetchWithAuth(`/api/invoices/${invoiceId}/credit-payout-options`, {
        credentials: 'include',
      })
      if (!response.ok) throw new Error('Failed to load credit payout options')
      return (await response.json()) as CreditPayoutOptions
    },
  })
}

export type PayoutCreditInput = {
  bookingDate: string
  amount: string
  reference: string
  payoutWay: PayoutWay
  registerId?: string
  receiptNumber?: string
  receiptDate?: string
  reason?: string
}

/** Payout of customer credit; one idempotency key per attempt, renewed after success (AUT-2945). */
export function usePayoutCredit(invoiceId: string) {
  const keyRef = useRef(generateId())
  const refresh = useRefreshInvoice(invoiceId)
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'credit', 'payout'],
    mutationFn: (input: PayoutCreditInput) =>
      postTransfer(`/api/invoices/${invoiceId}/credit-payouts`, { idempotencyKey: keyRef.current, ...input }),
    onSuccess: () => {
      keyRef.current = generateId()
      refresh()
    },
  })
}

export function useOffsetCredit(invoiceId: string) {
  const keyRef = useRef(generateId())
  const refresh = useRefreshInvoice(invoiceId)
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
  const refresh = useRefreshInvoice(invoiceId)
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'credit', 'reverse'],
    mutationFn: (input: { paymentId: string; reason: string }) =>
      postTransfer(`/api/invoices/${invoiceId}/credit-movements/${input.paymentId}/reverse`, {
        reason: input.reason,
      }),
    onSuccess: refresh,
  })
}
