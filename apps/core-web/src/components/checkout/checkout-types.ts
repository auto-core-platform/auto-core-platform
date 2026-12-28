import type { components } from '@/api/generated/openapi'

/** What "Kassieren" takes; the sales order and later the customer's share of a workshop order. */
export type CheckoutSummary = Pick<
  components['schemas']['SalesOrderCheckoutDto'],
  'recipientName' | 'recipientEmail' | 'gross' | 'downPayments' | 'amountToPay' | 'registers'
> & { paymentWay: NonNullable<components['schemas']['SalesOrderCheckoutDto']['paymentWay']> }

export type IssuedInvoice = { id: string; number: string; outstanding: string }

/** Draft and final number through the source document's own steps; repeatable. `onDraft` names a draft left behind. */
export type IssueInvoice = (onDraft: (invoiceId: string) => void) => Promise<IssuedInvoice>
