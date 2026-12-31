import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { receivablesKeys } from './receivables'
import { invoiceKeys } from './sales'
import { throwIfSalesResponseNotOk } from './sales-api-errors'
import { salesOrderKeys } from './sales-orders'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

type Schemas = components['schemas']

/** One recipient, one site and one month (YYYY-MM): what a collective invoice bills (AUT-4537). */
export type CollectiveInvoiceSelection = Pick<Schemas['IssueCollectiveInvoiceDto'], 'recipientCustomerId' | 'siteId' | 'month'>

export type CollectiveInvoicePreview = Schemas['CollectiveInvoicePreviewDto']
/** One invoice; a month with too many lines gives several. */
export type CollectivePreviewPart = Schemas['CollectivePreviewPartDto']
export type CollectivePreviewDelivery = Schemas['CollectivePreviewDeliveryDto']
export type CollectivePreviewLine = Schemas['CollectivePreviewLineDto']
/** Why a part cannot be issued now; `code` has its text in the error catalog. */
export type CollectiveInvoiceProblem = Schemas['CollectivePreviewProblemDto']
export type CollectiveInvoiceBlockedCustomer = Schemas['CollectivePreviewBlockedCustomerDto']

/** What the invoice would be right now, computed by the server; nothing is stored. Idle without a selection. */
export function useCollectiveInvoicePreview(selection: CollectiveInvoiceSelection | null) {
  return useQuery<CollectiveInvoicePreview>({
    queryKey: invoiceKeys.collectivePreview(selection),
    enabled: selection !== null,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/sales/collective-invoices/preview?${new URLSearchParams(selection ?? {})}`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.sales.fetchInvoiceFailed'))
      }
      return response.json() as Promise<CollectiveInvoicePreview>
    },
  })
}

export type IssueCollectiveInvoiceRequest = Schemas['IssueCollectiveInvoiceDto'] & { idempotencyKey: string }

/** Issues one part exactly as previewed; the server refuses it when a delivery changed since. */
export function useIssueCollectiveInvoice() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...invoiceKeys.all, 'issue-collective'],
    mutationFn: async ({ idempotencyKey, ...input }: IssueCollectiveInvoiceRequest) => {
      const response = await fetchWithAuth('/api/sales/collective-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(input),
      })
      await throwIfSalesResponseNotOk(response, 'Failed to issue the collective invoice')
      return response.json() as Promise<Schemas['IssuedCollectiveInvoiceDto']>
    },
    // Also after a refusal or a lost answer: the invoice may exist, or somebody else changed a delivery.
    onSettled: () => {
      // The preview and the deliveries without an invoice are part of the invoices.
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
      void queryClient.invalidateQueries({ queryKey: salesOrderKeys.all })
      void queryClient.invalidateQueries({ queryKey: receivablesKeys.all })
    },
  })
}
