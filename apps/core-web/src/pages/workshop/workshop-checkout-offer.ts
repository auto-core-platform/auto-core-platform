import { can, type Access } from '@/access/access'
import type { WorkshopOrderCheckout } from '@/api/workshop-order-checkout'
import { canInvoiceWorkshopOrder } from '@/features/actions/action-role-predicates'

const PAYABLE_INVOICE = ['DRAFT', 'FINALIZED', 'ISSUED']

/** Invoicing needs all of these; taking money needs one more, by the company's payment way. */
export function mayCheckOutWorkshopOrder(access: Access): boolean {
  return (
    canInvoiceWorkshopOrder(access) &&
    can(access, 'invoice.draft.create') &&
    can(access, 'invoice.issue') &&
    can(access, 'invoice.read')
  )
}

/**
 * What the one button of a finished order does (AUT-4738): `pay` invoices and takes the customer's share
 * ("Abrechnen und kassieren", later "Kassieren"), `close` finishes an order the customer pays nothing for.
 */
export type WorkshopCheckoutOffer =
  | { mode: 'pay'; issued: boolean; preview: WorkshopOrderCheckout & { paymentWay: NonNullable<WorkshopOrderCheckout['paymentWay']> } }
  | { mode: 'close'; preview: WorkshopOrderCheckout }

type OfferInput = {
  preview: WorkshopOrderCheckout | undefined
  access: Access
  status: string
  handedOver: boolean
}

export function workshopCheckoutOffer(input: OfferInput): WorkshopCheckoutOffer | null {
  const { preview, access, status } = input
  if (!preview?.amountToPay || !mayCheckOutWorkshopOrder(access)) return null
  if (status !== 'COMPLETED' && status !== 'INVOICED') return null
  return Number(preview.amountToPay) > 0 ? payOffer(preview, access, status) : closeOffer(preview, status, input.handedOver)
}

/** Nothing to take: done once the customer invoice is issued or the car is gone. */
function closeOffer(preview: WorkshopOrderCheckout, status: string, handedOver: boolean): WorkshopCheckoutOffer | null {
  const open = status === 'COMPLETED' && !handedOver && (!preview.invoice || preview.invoice.status === 'DRAFT')
  return open ? { mode: 'close', preview } : null
}

function payOffer(preview: WorkshopOrderCheckout, access: Access, status: string): WorkshopCheckoutOffer | null {
  const { invoice, paymentWay } = preview
  if (!paymentWay || (invoice && !PAYABLE_INVOICE.includes(invoice.status))) return null
  if (status === 'INVOICED' && !invoice) return null
  const right = paymentWay === 'REGISTER' ? 'cash_register.payment.take' : 'invoice.settlement.record'
  if (!can(access, right)) return null
  return { mode: 'pay', issued: Boolean(invoice && invoice.status !== 'DRAFT'), preview: { ...preview, paymentWay } }
}
