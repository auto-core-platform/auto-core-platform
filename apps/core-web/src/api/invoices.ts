import { useMutation, useQueryClient } from '@tanstack/react-query'
import { generateAndDownloadPdfBlob } from '@/lib/async-pdf'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { invoiceKeys } from './sales'
import type { CreateDraftInvoiceResponse, DiscountType, Invoice } from './types'
import { workshopKeys } from './workshop'

const INVOICES_API = '/api/invoices'
const SALES_INVOICES_API = '/api/sales/invoices'

export interface UpdateInvoiceDiscountLine {
  id: string
  discountType?: DiscountType | null
  discountValue?: number | null
}

export interface UpdateInvoiceDiscountPayload {
  globalDiscountType?: DiscountType | null
  globalDiscountValue?: number | null
  lineItems?: UpdateInvoiceDiscountLine[]
}

/** AUT-2023: the draft call may carry the advisor's reason for invoicing without an approved estimate. */
export interface CreateDraftInvoiceInput {
  orderId: string
  estimateOverrideReason?: string
}

function normalizeDraftInput(input: string | CreateDraftInvoiceInput): CreateDraftInvoiceInput {
  return typeof input === 'string' ? { orderId: input } : input
}

export function useCreateDraftInvoice() {
  const queryClient = useQueryClient()
    return useMutation({
    mutationKey: [...invoiceKeys.all, 'create-draft'],
    mutationFn: async (input: string | CreateDraftInvoiceInput) => {
      const { orderId, estimateOverrideReason } = normalizeDraftInput(input)
      const response = await fetchWithAuth(`${INVOICES_API}/drafts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workshopOrderId: orderId, estimateOverrideReason }),
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.invoices.createDraftFailed'))
      }
      return response.json() as Promise<CreateDraftInvoiceResponse>
    },
    onSuccess: (_invoice, input) => {
      const { orderId } = normalizeDraftInput(input)
      queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
    },
  })
}

export function useUpdateInvoiceDiscount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'update-discount'],
    mutationFn: async ({
      invoiceId,
      payload,
    }: {
      invoiceId: string
      payload: UpdateInvoiceDiscountPayload
    }) => {
      const response = await fetchWithAuth(
        `${INVOICES_API}/${invoiceId}/discounts`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.invoices.updateDiscountsFailed'))
      }
      return response.json() as Promise<Invoice>
    },
    onSuccess: (invoice) => {
      queryClient.setQueryData(invoiceKeys.detail(invoice.id), invoice)
    },
  })
}

export type IssueInvoiceInput =
  | string
  | {
      invoiceId: string
      overrideCustomerBlock?: boolean
      blockOverrideReason?: string
    }

export function useIssueInvoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'issue'],
    mutationFn: async (input: IssueInvoiceInput) => {
      const invoiceId = typeof input === 'string' ? input : input.invoiceId
      const body =
        typeof input === 'string' || !input.overrideCustomerBlock
          ? undefined
          : JSON.stringify({
              overrideCustomerBlock: true,
              blockOverrideReason: input.blockOverrideReason,
            })
      const response = await fetchWithAuth(
        `${INVOICES_API}/${invoiceId}/issue`,
        body
          ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body }
          : { method: 'PATCH' },
      )
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.invoices.issueFailed'))
      }
      return response.json() as Promise<Invoice>
    },
    onSuccess: (invoice) => {
      queryClient.setQueryData(invoiceKeys.detail(invoice.id), invoice)
      queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
      if (invoice.workshop_order_id) {
        queryClient.invalidateQueries({
          queryKey: workshopKeys.order(invoice.workshop_order_id),
        })
        queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      }
    },
  })
}

export async function fetchInvoicePdfGenerationError(
  invoiceId: string,
): Promise<string | null> {
  const response = await fetchWithAuth(`${SALES_INVOICES_API}/${invoiceId}`)
  if (!response.ok) {
    return null
  }
  const invoice = (await response.json()) as Invoice
  return invoice.pdf_generation_error ?? null
}

export async function generateAndDownloadInvoicePdf(
  invoiceId: string,
  options?: {
    onPoll?: (attempt: number) => void
    signal?: AbortSignal
  },
): Promise<Blob> {
  return generateAndDownloadPdfBlob({
    postUrl: `${INVOICES_API}/${invoiceId}/pdf`,
    getUrl: `${INVOICES_API}/${invoiceId}/pdf`,
    checkGenerationFailed: () => fetchInvoicePdfGenerationError(invoiceId),
    ...options,
  })
}

