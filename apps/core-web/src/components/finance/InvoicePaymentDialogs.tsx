import { BadDebtDialog } from './bad-debt/BadDebtDialog'
import { OffsetCreditDialog, PayoutCreditDialog } from './CreditMovementDialogs'
import { FinanceLocaleGate } from './FinanceLocaleGate'
import { RegisterPaymentDialog } from './register-payment/RegisterPaymentDialog'
import { RecordTransferDialog } from './TransferPaymentDialogs'
import type { InvoicePayments, PaymentDialog } from './use-invoice-payments'

/** The dialogs of the payment steps. They stand beside the page, because a dialog outlives the button that opened it. */
export function InvoicePaymentDialogs({ payments }: { payments: InvoicePayments }) {
  const { invoice, siteId, settlement, dialog, offered, closeDialog } = payments
  const isMounted = (name: PaymentDialog) => dialog === name || offered.includes(name)
  const bind = (name: PaymentDialog) => ({ invoiceId: invoice.id, open: dialog === name, onOpenChange: closeDialog })
  const outstanding = settlement?.outstanding === undefined ? undefined : Number(settlement.outstanding)
  const credit = Number(settlement?.invoiceCredit ?? 0)
  return (
    <FinanceLocaleGate>
      {dialog === 'register' && siteId ? <RegisterPaymentDialog siteId={siteId} invoiceId={invoice.id} onClose={closeDialog} /> : null}
      {isMounted('transfer') ? <RecordTransferDialog {...bind('transfer')} outstanding={outstanding} badDebtOpen={Number(settlement?.badDebtOpen ?? 0)} /> : null}
      {dialog === 'writeOff' ? <BadDebtDialog invoiceId={invoice.id} onClose={closeDialog} /> : null}
      {isMounted('payout') ? <PayoutCreditDialog {...bind('payout')} credit={credit} /> : null}
      {isMounted('offset') ? <OffsetCreditDialog {...bind('offset')} credit={credit} /> : null}
    </FinanceLocaleGate>
  )
}
