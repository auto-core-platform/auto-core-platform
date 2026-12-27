import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { fetchWithAuth } from '@/api/client'
import { usePaymentDelivery } from '@/api/payment-delivery'
import { refreshReceivables } from '@/api/receivables-refresh'
import { invoiceKeys } from '@/api/sales'
import {
  fetchSettlement,
  invoiceSettlementKeys,
  throwIfSettlementResponseNotOk,
  type SettlementResponse,
} from '@/api/useInvoiceSettlement'
import { vehicleStockKeys } from '@/api/vehicle-stock'
import { generateId } from '@/lib/id'

export type RecordTransferInput = { bookingDate: string; amount: string; reference: string; fromFinancer?: boolean; confirmWarnings?: boolean }

export async function postTransfer(path: string, payload: unknown): Promise<SettlementResponse> {
  const response = await fetchWithAuth(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = (await response.json().catch(() => ({}))) as SettlementResponse
  throwIfSettlementResponseNotOk(response, body, 'settlement.errors.recordFailed')
  return body
}

/** After money moved on one invoice: its detail, the invoice lists and the open items. */
export function useRefreshInvoice(invoiceId: string) {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
    void queryClient.invalidateQueries({ queryKey: invoiceSettlementKeys.detail(invoiceId) })
    refreshReceivables(queryClient)
  }
}

/** Records a bank transfer without a statement (AUT-2640); one idempotency key per attempt, renewed after success. */
export function useRecordTransferPayment(invoiceId: string) {
  const keyRef = useRef(generateId())
  const refresh = useRefreshInvoice(invoiceId)
  const queryClient = useQueryClient()
  const delivery = usePaymentDelivery()
  const mutation = useMutation({
    networkMode: 'always',
    mutationKey: [...invoiceKeys.all, 'transfer', 'record'],
    mutationFn: (input: RecordTransferInput) => {
      const idempotencyKey = keyRef.current
      return delivery.deliver({
        idempotencyKey,
        readState: () => fetchSettlement(invoiceId),
        send: () => postTransfer(`/api/invoices/${invoiceId}/transfer-payments`, { idempotencyKey, ...input }),
      })
    },
    onError: refresh,
    onSuccess: (_data, input) => {
      keyRef.current = generateId()
      refresh()
      // AUT-4600: the sale page shows what the bank still owes.
      if (input.fromFinancer) void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
  return { ...mutation, phase: delivery.phase, cancelQueued: delivery.cancel }
}

export function useReverseTransferPayment(invoiceId: string) {
  const refresh = useRefreshInvoice(invoiceId)
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'transfer', 'reverse'],
    mutationFn: (input: { paymentId: string; reason: string; reversalDate?: string }) =>
      postTransfer(`/api/invoices/${invoiceId}/transfer-payments/${input.paymentId}/reverse`, {
        reason: input.reason,
        ...(input.reversalDate ? { reversalDate: input.reversalDate } : {}),
      }),
    onSuccess: refresh,
  })
}

/** Storno of a cash or card payment settled in an external cash register (AUT-3319). */
export function useReverseExternalSettlement(invoiceId: string) {
  const refresh = useRefreshInvoice(invoiceId)
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'settlement', 'reverse'],
    mutationFn: (input: { paymentId: string; reason: string }) =>
      postTransfer(`/api/invoices/${invoiceId}/settlement/${input.paymentId}/reverse`, {
        reason: input.reason,
      }),
    onSuccess: refresh,
  })
}
