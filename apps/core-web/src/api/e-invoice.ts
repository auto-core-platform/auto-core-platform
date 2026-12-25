import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'

export type EInvoiceSeller = components['schemas']['EInvoiceSellerResponseDto']
export type EInvoiceSellerUpdate = components['schemas']['UpdateEInvoiceSellerDto']
export type EInvoiceRecipients = components['schemas']['EInvoiceRecipientsResponseDto']
export type EInvoiceRecipient = components['schemas']['EInvoiceRecipientDto']
export type EInvoiceRecipientUpdate = components['schemas']['UpsertEInvoiceRecipientDto']
export type InvoiceEInvoice = components['schemas']['InvoiceEInvoiceResponseDto']
export type InvoiceEInvoiceUpdate = components['schemas']['UpdateInvoiceEInvoiceDto']

export const eInvoiceKeys = {
  all: ['e-invoice'] as const,
  seller: (legalEntityId: string) => ['e-invoice', 'seller', legalEntityId] as const,
  recipients: (customerId: string) => ['e-invoice', 'recipients', customerId] as const,
  invoice: (invoiceId: string) => ['e-invoice', 'invoice', invoiceId] as const,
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
