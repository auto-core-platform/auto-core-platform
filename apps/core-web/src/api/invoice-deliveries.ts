import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { invoiceKeys } from './sales'
import type { components } from './generated/openapi'

export type InvoiceDeliveries = components['schemas']['InvoiceDeliveriesDto']
export type InvoiceDelivery = components['schemas']['InvoiceDeliveryDto']
export type InvoiceDeliveryDraft = components['schemas']['InvoiceDeliveryDraftDto']
export type CreateInvoiceDelivery = components['schemas']['CreateInvoiceDeliveryDto']

const deliveryKey = (invoiceId: string) => ['invoice-deliveries', invoiceId] as const
const deliveryDraftKey = (invoiceId: string) => [...deliveryKey(invoiceId), 'draft'] as const

const fetchDeliveries = (invoiceId: string) =>
  fetchJsonWithAuth<InvoiceDeliveries>(`/api/invoices/${invoiceId}/deliveries`, 'Failed to load delivery history')

export function useInvoiceDeliveries(invoiceId: string, enabled = true) {
  return useQuery({ queryKey: deliveryKey(invoiceId), queryFn: () => fetchDeliveries(invoiceId), enabled })
}

/** For the send form, which copies the recipient once: nothing is kept, so every opening reads it again. */
export function useInvoiceDeliveryDraft(invoiceId: string) {
  return useQuery({ queryKey: deliveryDraftKey(invoiceId), queryFn: () => fetchDeliveries(invoiceId), gcTime: 0 })
}

export function useCreateInvoiceDelivery(invoiceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['invoice-deliveries', 'create'],
    mutationFn: ({ body, idempotencyKey }: { body: CreateInvoiceDelivery; idempotencyKey: string }) =>
      fetchJsonWithAuth<InvoiceDelivery>(`/api/invoices/${invoiceId}/deliveries`, 'Failed to send invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(body),
      }),
    // Also after an error: an unconfirmed send is part of the history. The list filter "not sent" changes too.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: deliveryKey(invoiceId) }),
        queryClient.invalidateQueries({ queryKey: invoiceKeys.all }),
      ]),
  })
}
