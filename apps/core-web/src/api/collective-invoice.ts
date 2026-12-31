import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { invoiceKeys } from './sales'
import { throwIfSalesResponseNotOk } from './sales-api-errors'
import { salesOrderKeys } from './sales-orders'
import { CREDIT_NOTES_ROOT, RECEIVABLES_ROOT } from '@/features/realtime/realtime-query-roots'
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

/** One company and one month (YYYY-MM): all its collective invoices, page by page (AUT-4540). */
export type CollectiveOverviewSelection = { legalEntityId: string; month: string; page: number }
export type CollectiveInvoiceOverview = Schemas['CollectiveInvoiceOverviewDto']
/** One invoice of the overview, without its deliveries. */
export type CollectiveInvoiceOverviewRow = Schemas['CollectiveOverviewRowDto']
export type IssuedCollectiveInvoice = Schemas['IssuedCollectiveInvoiceDto']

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
    // Opened from a row of the overview: corrected data must show at once.
    staleTime: 0,
  })
}

const overviewParams = ({ legalEntityId, month, page }: CollectiveOverviewSelection) =>
  new URLSearchParams({ legalEntityId, month, page: String(page) })

/** The open collective invoices of a company and month, one request for all rows. Idle without a selection. */
export function useCollectiveInvoiceOverview(selection: CollectiveOverviewSelection | null) {
  return useQuery<CollectiveInvoiceOverview>({
    queryKey: invoiceKeys.collectiveOverview(selection),
    enabled: selection !== null,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/sales/collective-invoices/overview?${selection ? overviewParams(selection) : ''}`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.sales.fetchInvoiceFailed'))
      }
      return response.json() as Promise<CollectiveInvoiceOverview>
    },
    // Corrected data must show when the user comes back to the page, but the list must not move under the user.
    staleTime: 0,
    refetchOnWindowFocus: false,
  })
}

export type IssueCollectiveInvoiceRequest = Schemas['IssueCollectiveInvoiceDto'] & { idempotencyKey: string }

/** Sends one invoice; without a clear answer send the same request again. */
export async function postCollectiveInvoice({ idempotencyKey, ...input }: IssueCollectiveInvoiceRequest): Promise<IssuedCollectiveInvoice> {
  const response = await fetchWithAuth('/api/sales/collective-invoices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  })
  await throwIfSalesResponseNotOk(response, 'Failed to issue the collective invoice')
  return response.json() as Promise<IssuedCollectiveInvoice>
}

/** Preview, overview and the deliveries without an invoice are part of the invoices. */
export function refreshAfterCollectiveInvoice(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: invoiceKeys.all }),
    queryClient.invalidateQueries({ queryKey: salesOrderKeys.all }),
    queryClient.invalidateQueries({ queryKey: RECEIVABLES_ROOT }),
  ])
}

/** Issues one part exactly as previewed; the server refuses it when a delivery changed since. */
export function useIssueCollectiveInvoice() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...invoiceKeys.all, 'issue-collective'],
    mutationFn: postCollectiveInvoice,
    // Also after a refusal or a lost answer: the invoice may exist, or somebody else changed a delivery.
    onSettled: () => {
      void refreshAfterCollectiveInvoice(queryClient)
    },
  })
}

/** Gives the deliveries that a billing-error credit note opened again another invoice recipient (AUT-4541). */
export function useChangeCollectiveRecipient() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...invoiceKeys.all, 'change-collective-recipient'],
    mutationFn: async (input: Schemas['ChangeCollectiveRecipientDto']) => {
      const response = await fetchWithAuth('/api/sales/collective-invoices/recipient', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      await throwIfSalesResponseNotOk(response, 'Failed to change the invoice recipient')
    },
    // Also after a refusal: the deliveries may be billed again meanwhile.
    onSettled: () => {
      void refreshAfterCollectiveInvoice(queryClient)
      void queryClient.invalidateQueries({ queryKey: CREDIT_NOTES_ROOT })
    },
  })
}
