import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCreateInvoiceFromOrder } from '@/api/sales-orders'
import type { Invoice, InvoiceListEntry, SalesOrder } from '@/api/types'
import type { NavigateFunction } from 'react-router-dom'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { normalizeApiError } from '@/api/api-error'
import { getErrorMessage, getErrorCode } from '@/lib/error-utils'
import { describePendingCreateError, useListPendingCreate, useReopenedCreate } from '@/features/interaction/use-list-pending-create'
import { openCreditLimitWarning } from '@/features/credit-limit/credit-limit-warning-store'
import { requestInvoiceDraftEditorNavigation } from './invoice-draft-editor-navigation'

export type InvoiceDraftCreateRequest = {
  orderId: string
  customerName: string
  /** AUT-3373: bill only what is in stock. */
  partial?: boolean
}

let queuedCreate: InvoiceDraftCreateRequest | null = null

/** Hands a sales-order draft to the invoice list. A second handoff for the same order is ignored. */
export function queueInvoiceDraftCreate(request: InvoiceDraftCreateRequest) {
  if (queuedCreate?.orderId === request.orderId) return
  queuedCreate = request
}

export function invoiceOrderCustomerName(order: SalesOrder): string {
  const customer = order.customer
  return customer.type === 'COMPANY' && customer.company_name
    ? customer.company_name
    : `${customer.first_name} ${customer.last_name}`.trim()
}

export function invoiceDraftRequestFor(order: SalesOrder): InvoiceDraftCreateRequest {
  return { orderId: order.id, customerName: invoiceOrderCustomerName(order) }
}

export function handOffInvoiceDraft(order: SalesOrder, navigate: NavigateFunction, partial?: boolean) {
  queueInvoiceDraftCreate({ ...invoiceDraftRequestFor(order), partial })
  navigate(APP_ROUTE_PATHS.salesInvoices, { replace: true })
}

export function takeQueuedInvoiceDraftCreate() {
  const request = queuedCreate
  queuedCreate = null
  return request
}

/** Presentation-only row: the customer name, no number, price or actions. */
function buildPendingInvoice(localId: string, payload: InvoiceDraftCreateRequest): Invoice {
  return {
    id: localId,
    status: 'DRAFT',
    customer_id: '',
    customer: {
      id: '',
      type: 'PRIVATE',
      first_name: payload.customerName,
      last_name: '',
    },
    date: '',
    due_date: '',
    total_net: '',
    total_tax: '',
    total_gross: '',
    items: [],
    invoice_number: null,
    sales_order_id: payload.orderId,
  } as Invoice
}

const ORDER_HAS_INVOICE_CODE = 'SALES_ORDER_HAS_INVOICE'

/** The invoice a refused create points to (the order already has one), if the server named it. */
export function existingInvoiceIdFromError(error: unknown): string | null {
  if (getErrorCode(error) !== ORDER_HAS_INVOICE_CODE) return null
  return normalizeApiError(error)?.params.invoiceId ?? null
}

/** Sales-invoice draft creation stays server-confirmed behind a pending list row (ADR-0036 R1). */
export function useInvoicePendingCreate(serverRows: InvoiceListEntry[], dataUpdatedAt: number) {
  const { t } = useTranslation('sales')
  const createInvoice = useCreateInvoiceFromOrder()
  const pending = useListPendingCreate<InvoiceDraftCreateRequest, InvoiceListEntry>({
    create: ({ orderId, partial }) => createInvoice.mutateAsync(partial ? { orderId, partial } : orderId),
    buildRow: buildPendingInvoice,
    serverRows,
    dataUpdatedAt,
    describeError: (error) =>
      getErrorCode(error) === ORDER_HAS_INVOICE_CODE
        ? getErrorMessage(error, t('invoices.list.createFailed'))
        : describePendingCreateError(error, {
            unconfirmed: t('invoices.list.createUnconfirmed'),
            failed: t('invoices.list.createFailed'),
          }),
    onFailed: (error) => {
      const invoiceId = existingInvoiceIdFromError(error)
      if (!invoiceId) return
      toast.info(getErrorMessage(error, t('invoices.list.createFailed')))
      requestInvoiceDraftEditorNavigation(invoiceId)
    },
    takeOverFailure: (error, payload) => openCreditLimitWarning(error, { orderId: payload.orderId, partial: payload.partial }),
    onCreated: (created) => {
      toast.success(t('orders.detail.invoiceDraftCreated'))
      requestInvoiceDraftEditorNavigation(created.id)
    },
  })

  const { submit } = pending
  useEffect(() => {
    const request = takeQueuedInvoiceDraftCreate()
    if (request) submit(request)
  }, [submit])

  return { ...pending, ...useReopenedCreate(pending.reopen) }
}
