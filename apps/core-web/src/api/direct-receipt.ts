import { vendorKeys } from './vendor-keys'
import { purchasePartCostKeys } from './purchase-part-costs'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { counterPartKeys } from './counter-part-keys'
import type { components } from './generated/openapi'
import { inventoryKeys } from './inventory'
import { purchaseOrderKeys } from './purchase-orders'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'

type Schemas = components['schemas']
export type DirectReceiptPayload = Schemas['CreateDirectReceiptDto']
export type DirectReceiptCheck = Schemas['CheckDirectReceiptResponseDto']
export type DirectReceiptOpenLine = Schemas['DirectReceiptOpenLineDto']

const API = '/api/purchase-orders/direct-receipt'

async function postJson<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetchWithAuth(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  if (!res.ok) await throwHttpError(res, i18n.t('common:apiErrors.purchaseOrders.receiveFailed'))
  return res.json() as Promise<T>
}

/** Same delivery note booked before, and open order lines of this supplier that hold one of the parts. */
export function useCheckDirectReceipt() {
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, 'direct-receipt-check'],
    mutationFn: (body: Schemas['CheckDirectReceiptDto']) => postJson<DirectReceiptCheck>(`${API}/check`, body),
  })
}

export function useCreateDirectReceipt() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, 'direct-receipt'],
    mutationFn: ({ payload, idempotencyKey }: { payload: DirectReceiptPayload; idempotencyKey: string }) =>
      postJson<Schemas['DirectReceiptResponseDto']>(API, payload, { 'Idempotency-Key': idempotencyKey }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all }),
        queryClient.invalidateQueries({ queryKey: inventoryKeys.all }),
        queryClient.invalidateQueries({ queryKey: vendorKeys.allArticles() }),
        queryClient.invalidateQueries({ queryKey: purchasePartCostKeys.all }),
        queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.unbilledAll() }),
        queryClient.invalidateQueries({ queryKey: counterPartKeys.all }),
      ]),
  })
}
