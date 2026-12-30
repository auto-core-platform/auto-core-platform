import { useMutation, useQueryClient } from '@tanstack/react-query'
import { generateAndDownloadPdfBlob } from '@/lib/async-pdf'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { recallConfirmation, withRecallBillingConfirmation } from '@/features/workshop/recall-billing'
import { fetchWithAuth } from './client'
import { invoiceKeys } from './sales'
import { invalidateOrderWarrantyClaims } from './warranty-claims'
import type { CreateDraftInvoiceResponse, DiscountType, Invoice } from './types'
import { workshopKeys } from './workshop'

const INVOICES_API = '/api/invoices'
const SALES_INVOICES_API = '/api/sales/invoices'

const jsonBody = (body: object) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export interface UpdateInvoiceDiscountLine {
  id: string
  discountType?: DiscountType | null
  discountValue?: number | null
}

export interface UpdateInvoiceDiscountPayload {
  globalDiscountType?: DiscountType | null
  globalDiscountValue?: number | null
  lineItems?: UpdateInvoiceDiscountLine[]
  /** AUT-4064: agreed final price; the server computes the invoice discount. */
  targetGross?: number
}

/** AUT-2023: the draft call may carry the advisor's reason for invoicing without an approved estimate. */
export interface CreateDraftInvoiceInput {
  orderId: string
  estimateOverrideReason?: string
}

/** `afterCreate` runs before the order refetch links the new draft, e.g. to store entered discounts on it. */
export function useCreateDraftInvoice(afterCreate?: (created: CreateDraftInvoiceResponse) => Promise<void>) {
  const queryClient = useQueryClient()
    return useMutation({
    mutationKey: [...invoiceKeys.all, 'create-draft'],
    mutationFn: async (input: string | CreateDraftInvoiceInput) => {
      const { orderId, estimateOverrideReason } = typeof input === 'string' ? { orderId: input } : input
      const response = await withRecallBillingConfirmation(async (confirmed) => {
        const attempt = await fetchWithAuth(`${INVOICES_API}/drafts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workshopOrderId: orderId, estimateOverrideReason, ...recallConfirmation(confirmed) }),
        })
        if (!attempt.ok) {
          await throwHttpError(attempt, i18n.t('common:apiErrors.invoices.createDraftFailed'))
        }
        return attempt
      })
      const created = (await response.json()) as CreateDraftInvoiceResponse
      await afterCreate?.(created)
      return created
    },
    onSuccess: (_invoice, input) => {
      const orderId = typeof input === 'string' ? input : input.orderId
      queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
      invalidateOrderWarrantyClaims(queryClient, orderId)
    },
  })
}

/** AUT-4049: reopens an invoiced order so that new lines can go on an additional invoice. */
export function useStartSupplementaryBilling() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'supplementary-billing'],
    mutationFn: async (orderId: string) => {
      const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/supplementary-billing`, {
        method: 'POST',
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('workshop:billingNotice.supplementaryFailed'))
      }
    },
    onSuccess: (_result, orderId) => {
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
      // The invoice list shows the same total as the draft.
      queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
    },
  })
}

export type IssueInvoiceInput =
  | string
  | {
      invoiceId: string
      overrideCustomerBlock?: boolean
      blockOverrideReason?: string
      /** AUT-4588: owner and admin issue without the payer's numbers. */
      payerReferenceOverrideReason?: string
    }

function issueBody(input: IssueInvoiceInput): string | undefined {
  if (typeof input === 'string') return undefined
  const { overrideCustomerBlock, blockOverrideReason, payerReferenceOverrideReason } = input
  if (!overrideCustomerBlock && !payerReferenceOverrideReason) return undefined
  return JSON.stringify({
    ...(overrideCustomerBlock ? { overrideCustomerBlock: true, blockOverrideReason } : {}),
    ...(payerReferenceOverrideReason ? { payerReferenceOverrideReason } : {}),
  })
}

export function useIssueInvoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'issue'],
    mutationFn: async (input: IssueInvoiceInput) => {
      const invoiceId = typeof input === 'string' ? input : input.invoiceId
      const body = issueBody(input)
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
        invalidateOrderWarrantyClaims(queryClient, invoice.workshop_order_id)
      }
    },
  })
}

function invalidateWorkshopInvoiceDraft(
  queryClient: ReturnType<typeof useQueryClient>,
  invoiceId: string,
  orderId?: string | null,
) {
  queryClient.invalidateQueries({ queryKey: invoiceKeys.detail(invoiceId) })
  queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
  queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
  if (orderId) {
    queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
    invalidateOrderWarrantyClaims(queryClient, orderId)
  }
}

/** AUT-2422: replaces the lines of a workshop draft by the current billable lines of its order. */
export function useRegenerateDraftInvoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'regenerate-draft'],
    mutationFn: async (invoiceId: string) => {
      const response = await withRecallBillingConfirmation(async (confirmed) => {
        const attempt = await fetchWithAuth(`${INVOICES_API}/${invoiceId}/regenerate`, {
          method: 'PATCH',
          ...(confirmed ? jsonBody(recallConfirmation(confirmed)) : {}),
        })
        if (!attempt.ok) {
          await throwHttpError(attempt, i18n.t('common:apiErrors.invoices.regenerateDraftFailed'))
        }
        return attempt
      })
      return response.json() as Promise<Invoice>
    },
    onSuccess: (invoice) => {
      queryClient.setQueryData(invoiceKeys.detail(invoice.id), invoice)
      invalidateWorkshopInvoiceDraft(queryClient, invoice.id, invoice.workshop_order_id)
    },
  })
}

/** AUT-2422: discards a workshop draft; the order can then create a new one. */
export function useDiscardDraftInvoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'discard-draft'],
    mutationFn: async ({ invoiceId }: { invoiceId: string; orderId?: string | null }) => {
      const response = await fetchWithAuth(`${INVOICES_API}/${invoiceId}`, { method: 'DELETE' })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.invoices.discardDraftFailed'))
      }
    },
    onSuccess: (_result, { invoiceId, orderId }) => {
      queryClient.removeQueries({ queryKey: invoiceKeys.detail(invoiceId) })
      invalidateWorkshopInvoiceDraft(queryClient, invoiceId, orderId)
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
    /** AUT-3324: only read; generation is requested when the PDF is missing. */
    readFirst?: boolean
  },
): Promise<Blob> {
  return generateAndDownloadPdfBlob({
    postUrl: `${INVOICES_API}/${invoiceId}/pdf`,
    getUrl: `${INVOICES_API}/${invoiceId}/pdf`,
    checkGenerationFailed: () => fetchInvoicePdfGenerationError(invoiceId),
    ...options,
  })
}


/** The customer document as PDF. A draft is watermarked; nothing is stored. */
export async function fetchInvoicePreview(invoiceId: string): Promise<Blob> {
  const response = await fetchWithAuth(`${INVOICES_API}/${invoiceId}/preview`)
  if (!response.ok) {
    await throwHttpError(response, i18n.t('sales:invoices.detail.previewError'))
  }
  return response.blob()
}

/** AUT-3333: an empty invoice draft for a customer, without an order. */
export function useCreateFreeInvoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...invoiceKeys.all, 'create-free'],
    mutationFn: async (customerId: string) => {
      const response = await fetchWithAuth('/api/sales/free-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId }),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('sales:invoices.free.failed'))
      return (await response.json()) as { id: string }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
    },
  })
}
