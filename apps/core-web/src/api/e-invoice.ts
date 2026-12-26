import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchJsonWithAuth } from './api-error'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type EInvoiceSeller = components['schemas']['EInvoiceSellerResponseDto']
export type EInvoiceSellerUpdate = components['schemas']['UpdateEInvoiceSellerDto']
export type EInvoiceRecipients = components['schemas']['EInvoiceRecipientsResponseDto']
export type EInvoiceRecipient = components['schemas']['EInvoiceRecipientDto']
export type EInvoiceRecipientUpdate = components['schemas']['UpsertEInvoiceRecipientDto']
export type InvoiceEInvoice = components['schemas']['InvoiceEInvoiceResponseDto']
export type InvoiceEInvoiceUpdate = components['schemas']['UpdateInvoiceEInvoiceDto']
export type EInvoiceStatus = components['schemas']['EInvoiceStatusDto']
/** The two documents that can carry a structured invoice, as their API path segment. */
export type EInvoiceParentPath = 'invoices' | 'credit-notes'
export type EInvoiceArtifact = 'xml' | 'hybrid'

export const eInvoiceKeys = {
  all: ['e-invoice'] as const,
  seller: (legalEntityId: string) => ['e-invoice', 'seller', legalEntityId] as const,
  recipients: (customerId: string) => ['e-invoice', 'recipients', customerId] as const,
  invoice: (invoiceId: string) => ['e-invoice', 'invoice', invoiceId] as const,
  document: (parent: EInvoiceParentPath, id: string) => ['e-invoice', 'document', parent, id] as const,
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

export function useEInvoiceSeller(legalEntityId: string) {
  return useQuery<EInvoiceSeller>({
    queryKey: eInvoiceKeys.seller(legalEntityId),
    queryFn: () =>
      fetchJsonWithAuth(`/api/legal-entities/${legalEntityId}/e-invoicing`, 'Failed to load e-invoicing'),
    enabled: Boolean(legalEntityId),
  })
}

export function useUpdateEInvoiceSeller(legalEntityId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['e-invoice', 'seller', 'update'],
    mutationFn: (payload: EInvoiceSellerUpdate) =>
      fetchJsonWithAuth<EInvoiceSeller>(
        `/api/legal-entities/${legalEntityId}/e-invoicing`,
        'Failed to save e-invoicing',
        { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(payload) },
      ),
    onSuccess: (data) => queryClient.setQueryData(eInvoiceKeys.seller(legalEntityId), data),
  })
}

export function useEInvoiceRecipients(customerId: string) {
  return useQuery<EInvoiceRecipients>({
    queryKey: eInvoiceKeys.recipients(customerId),
    queryFn: () =>
      fetchJsonWithAuth(`/api/customers/${customerId}/e-invoice-recipient`, 'Failed to load e-invoicing'),
  })
}

export function useSaveEInvoiceRecipient(customerId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['e-invoice', 'recipients', 'save'],
    mutationFn: (payload: EInvoiceRecipientUpdate) =>
      fetchJsonWithAuth<EInvoiceRecipient>(
        `/api/customers/${customerId}/e-invoice-recipient`,
        'Failed to save e-invoicing',
        { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(payload) },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: eInvoiceKeys.all }),
  })
}

/** The bill-to customer is part of the key, so a change of recipient reloads the preview at once. */
export function useInvoiceEInvoice(invoiceId: string, customerId: string | undefined) {
  return useQuery<InvoiceEInvoice>({
    queryKey: [...eInvoiceKeys.invoice(invoiceId), customerId ?? null],
    queryFn: () => {
      const query = customerId ? `?customerId=${encodeURIComponent(customerId)}` : ''
      return fetchJsonWithAuth(`/api/invoices/${invoiceId}/e-invoice-recipient${query}`, 'Failed to load e-invoicing')
    },
    placeholderData: keepPreviousData,
  })
}

export function useUpdateInvoiceEInvoice(invoiceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['e-invoice', 'invoice', 'update'],
    mutationFn: (payload: InvoiceEInvoiceUpdate) =>
      fetchJsonWithAuth<InvoiceEInvoice>(
        `/api/invoices/${invoiceId}/e-invoice-recipient`,
        'Failed to save e-invoicing',
        { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(payload) },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: eInvoiceKeys.invoice(invoiceId) }),
  })
}

const WAITING_PUBLICATION = ['PENDING', 'VERIFYING', 'RETRYABLE']
const WAITING_DELIVERY = ['PENDING', 'SENDING', 'RETRYABLE']

/** The outbox moves on its own, so an open publication or delivery is read again. */
function statusRefetchInterval(status: EInvoiceStatus | undefined) {
  if (!status?.structured) return false
  const waiting =
    WAITING_PUBLICATION.includes(status.publication ?? '') ||
    Boolean(status.deliveries?.some((delivery) => WAITING_DELIVERY.includes(delivery.state)))
  return waiting ? 15_000 : false
}

export function useEInvoiceStatus(parent: EInvoiceParentPath, id: string) {
  return useQuery<EInvoiceStatus>({
    queryKey: eInvoiceKeys.document(parent, id),
    queryFn: () => fetchJsonWithAuth(`/api/${parent}/${id}/e-invoice`, 'Failed to load e-invoicing'),
    enabled: Boolean(id),
    refetchInterval: (query) => statusRefetchInterval(query.state.data),
  })
}

export async function fetchEInvoiceArtifact(
  parent: EInvoiceParentPath,
  id: string,
  kind: EInvoiceArtifact,
  errorMessage: string,
): Promise<Blob> {
  const response = await fetchWithAuth(`/api/${parent}/${id}/e-invoice/artifacts/${kind}`)
  if (!response.ok) await throwHttpError(response, errorMessage)
  return response.blob()
}

export function useSendEInvoice(parent: EInvoiceParentPath, id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['e-invoice', 'document', 'send'],
    mutationFn: ({ customerId, idempotencyKey }: { customerId: string; idempotencyKey: string }) =>
      fetchJsonWithAuth<components['schemas']['EInvoiceDeliveryAcceptedDto']>(
        `/api/${parent}/${id}/e-invoice/deliveries`,
        'Failed to send e-invoice',
        {
          method: 'POST',
          headers: { ...JSON_HEADERS, 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify({ channel: 'EMAIL', recipient_customer_id: customerId }),
        },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: eInvoiceKeys.document(parent, id) }),
  })
}
