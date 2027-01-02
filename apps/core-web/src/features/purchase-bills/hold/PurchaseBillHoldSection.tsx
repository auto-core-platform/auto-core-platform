import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { PurchaseInvoice } from '@/api/types'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createPurchaseInvoiceHoldActions,
  type PurchaseInvoiceHoldRecord,
} from '@/features/actions/purchase-invoice-hold-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { formatDate } from '@/lib/format'
import { PurchaseBillHoldDialog } from './PurchaseBillHoldDialog'
import { PurchaseBillHoldMark, PurchaseBillPayableRest } from './PurchaseBillHoldMark'
import { PurchaseBillReleaseHoldDialog } from './PurchaseBillReleaseHoldDialog'

function isHoldable(invoice: PurchaseInvoice): boolean {
  if (invoice.reverses_invoice_id || (invoice.reversals?.length ?? 0) > 0) return false
  return invoice.status === 'DRAFT' || (invoice.status === 'POSTED' && Number(invoice.open_amount) > 0)
}

/** Active mark with its note, last day and the offer to remove it, or the hint that it ran out. */
function HoldNotice({ invoice }: { invoice: PurchaseInvoice }) {
  const { t } = useTranslation('finance')
  const { hold } = invoice
  if (!hold) return <p className="text-sm font-medium">{t('purchaseBills.hold.expired')}</p>
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <PurchaseBillHoldMark hold={hold} />
        {hold.until ? <span>{t('purchaseBills.hold.untilDate', { date: formatDate(hold.until) })}</span> : null}
      </div>
      <PurchaseBillPayableRest hold={hold} />
      {hold.note ? <p className="break-words">{hold.note}</p> : null}
      {invoice.hold_credit_received ? <p className="font-medium">{t('purchaseBills.hold.creditReceived')}</p> : null}
    </div>
  )
}

/** "Zahlung zurückhalten" of a supplier bill (AUT-4911): the button, or the mark with its buttons once it is set. */
export function PurchaseBillHoldSection({ invoice }: { invoice: PurchaseInvoice }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [dialog, setDialog] = useState<'hold' | 'release' | null>(null)
  const actions = useMemo(() => createPurchaseInvoiceHoldActions(t), [t])
  const actionList = useMemo(() => [actions.hold, actions.release], [actions])
  const holdable = isHoldable(invoice)
  const held = Boolean(invoice.hold)
  const expired = Boolean(invoice.hold_expired)
  const mayRelease = can(access, 'purchase.invoice.pay')
  const record = useMemo<PurchaseInvoiceHoldRecord>(
    () => ({ id: invoice.id, holdable, held, expired, mayRelease }),
    [invoice.id, holdable, held, expired, mayRelease],
  )
  const context = useMemo(() => ({ openHold: () => setDialog('hold'), openRelease: () => setDialog('release') }), [])
  usePublishCurrentRecordActions('purchase_bill', record, actionList, context, access, invoice.vendor_invoice_number)
  const close = () => setDialog(null)
  const marked = held || expired
  if (!marked && !(actions.hold.isAllowed(access) && holdable)) return null

  const buttons = actionList.map((action) => (
    <RegistryActionButton
      key={action.id}
      action={action}
      record={record}
      runContext={context}
      access={access}
      className="max-md:min-h-11"
    />
  ))
  return (
    <>
      {marked ? (
        <section
          aria-label={t('purchaseBills.hold.title')}
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning p-4"
          data-testid="purchase-bill-hold"
        >
          <HoldNotice invoice={invoice} />
          <div className="flex flex-wrap gap-2">{buttons}</div>
        </section>
      ) : (
        <div className="flex justify-end">{buttons}</div>
      )}
      {dialog === 'hold' ? <PurchaseBillHoldDialog invoice={invoice} onClose={close} /> : null}
      {dialog === 'release' ? (
        <PurchaseBillReleaseHoldDialog invoiceId={invoice.id} number={invoice.vendor_invoice_number} onClose={close} />
      ) : null}
    </>
  )
}
