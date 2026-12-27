import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { invoiceKeys } from './sales'
import type { components } from './generated/openapi'

export type InvoiceDeliveries = components['schemas']['InvoiceDeliveriesDto']
export type InvoiceDelivery = components['schemas']['InvoiceDeliveryDto']
export type InvoiceDeliveryDraft = components['schemas']['InvoiceDeliveryDraftDto']
export type CreateInvoiceDelivery = components['schemas']['CreateInvoiceDeliveryDto']

const deliveryKey = (invoiceId: string) => ['invoice-deliveries', invoiceId] as const

export function useInvoiceDeliveries(invoiceId: string, enabled = true) {
  return useQuery<InvoiceDeliveries>({
    queryKey: deliveryKey(invoiceId),
    queryFn: () => fetchJsonWithAuth(`/api/invoices/${invoiceId}/deliveries`, 'Failed to load delivery history'),
    enabled,
  })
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
