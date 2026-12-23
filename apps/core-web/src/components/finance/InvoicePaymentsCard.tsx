import { useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInvoiceSettlementActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { OffsetCreditDialog, PayoutCreditDialog, ReverseCreditDialog } from '@/components/finance/CreditMovementDialogs'
import { RecordTransferDialog, ReverseTransferDialog } from '@/components/finance/TransferPaymentDialogs'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { BankPaymentHistoryItem, SettlementResponse } from '@/api/useInvoiceSettlement'
import { InvoiceWriteOffDetails, WriteOffReceiptPrintSheet, type WriteOff } from '@/components/finance/InvoiceWriteOff'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'

function paymentSourceLabel(item: BankPaymentHistoryItem, t: TFunction<'finance'>): string {
  if (item.method === 'CASH') return t('settlement.methodCash')
  if (item.method === 'CARD') return t('settlement.methodCard')
  if (item.method === 'CREDIT_REFUND') return t('settlement.credit.sourcePayout')
  if (item.method === 'CREDIT_OFFSET') return t('settlement.credit.sourceOffset')
  return item.manual ? t('settlement.payments.sourceTransfer') : t('settlement.payments.sourceBank')
}

function isCreditMovement(item: BankPaymentHistoryItem): boolean {
  return item.method === 'CREDIT_REFUND' || item.method === 'CREDIT_OFFSET'
}

function WriteOffBlock({ writeOff, invoiceId, onPrint }: { writeOff: WriteOff; invoiceId: string; onPrint: (writeOff: WriteOff) => void }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  return (
    <div className="flex basis-full flex-wrap items-center justify-between gap-2">
      <InvoiceWriteOffDetails writeOff={writeOff} />
      {writeOff.reversed ? null : (
        <RegistryActionButton
          action={createInvoiceSettlementActions(t).printWriteOffReceipt}
          record={record}
          runContext={{ run: () => onPrint(writeOff) }}
          access={access}
          size="sm"
          variant="outline"
          className="max-sm:min-h-11"
        />
      )}
    </div>
  )
}

function PaymentRow({
  item,
  onReverse,
  invoiceId,
  onPrint,
}: {
  invoiceId: string
  onPrint: (writeOff: WriteOff) => void
  item: BankPaymentHistoryItem
  onReverse: ((payment: { id: string; credit: boolean }) => void) | undefined
}) {
  const { t, i18n } = useTranslation('finance')
  const reversed = item.status === 'REVERSED'
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm"
      data-testid="invoice-payment-row"
    >
      <span className="min-w-24 text-muted-foreground">
        {item.bookingDate ? formatIsoDateOnlyLocalized(item.bookingDate, i18n.language) : '–'}
      </span>
      <span className={reversed ? 'font-medium text-muted-foreground line-through' : 'font-medium'}>
        {formatCurrency(Number(item.amount))}
      </span>
      <span className="text-muted-foreground">{paymentSourceLabel(item, t)}</span>
      <span className="min-w-0 break-all text-muted-foreground">{item.reference ?? '–'}</span>
      <StatusBadge
        status={item.status}
        label={reversed ? t('settlement.payments.reversed') : t('settlement.payments.booked')}
      />
      {item.writeOff ? <WriteOffBlock writeOff={item.writeOff} invoiceId={invoiceId} onPrint={onPrint} /> : null}
      {reversed && item.manual && item.reversalReason ? (
        <span className="basis-full text-xs text-muted-foreground">
          {t('settlement.payments.reversalReason', { reason: item.reversalReason })}
        </span>
      ) : null}
      {onReverse && item.manual && !reversed ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-sm:min-h-11"
          data-testid="reverse-transfer"
          onClick={() => onReverse({ id: item.id, credit: isCreditMovement(item) })}
        >
          {t('settlement.payments.reverse')}
        </Button>
      ) : null}
    </li>
  )
}

type CardProps = {
  settlement: SettlementResponse | undefined
  invoiceId: string
  invoiceStatus: string
  /** Named on the printed write-off receipt. */
  invoiceNumber?: string | null
  customerName?: string
}

/**
 * Payment history of an invoice: date, amount, source, internal reference and status; never payer data (AUT-2633).
 * Also the place to record a bank transfer without a statement and to reverse it (AUT-2640), and to pay out or offset
 * the customer credit of the invoice (AUT-2945).
 */
export function InvoicePaymentsCard({ settlement, invoiceId, invoiceStatus, invoiceNumber, customerName }: CardProps) {
  const access = useAccess()
  const payments = settlement?.bankPayments ?? []
  const outstanding = settlement?.outstanding === undefined ? undefined : Number(settlement.outstanding)
  const invoiceCredit = Number(settlement?.invoiceCredit ?? 0)
  const canRecordRight = can(access, 'invoice.transfer.record')
  const canRecord = canRecordRight && isSettleableStatus(invoiceStatus) && (outstanding === undefined || outstanding > 0)
  const credit = canRecordRight && invoiceCredit > 0 ? invoiceCredit : 0
  // No settlement data (role without read right) and nothing to record: no card instead of an empty one.
  if (payments.length === 0 && !canRecord && credit === 0) return null
  return (
    <FinanceLocaleGate>
      <InvoicePaymentsCardLoaded
        payments={payments}
        invoiceId={invoiceId}
        receipt={{ invoiceNumber: invoiceNumber ?? '', customerName: customerName ?? '' }}
        outstanding={outstanding}
        canRecord={canRecord}
        credit={credit}
        canReverse={can(access, 'invoice.transfer.reverse')}
      />
    </FinanceLocaleGate>
  )
}

type LoadedProps = {
  payments: BankPaymentHistoryItem[]
  invoiceId: string
  outstanding: number | undefined
  canRecord: boolean
  /** Customer credit of this invoice the user may pay out or offset; 0 hides both actions. */
  credit: number
  canReverse: boolean
  receipt: { invoiceNumber: string; customerName: string }
}

type Reversing = { id: string; credit: boolean }

type RunContext = { run: () => void }

/** Header buttons: payout and offset (with credit) and "Überweisung erfassen" (open invoice). */
function CardActions({
  invoiceId,
  canRecord,
  credit,
  contexts,
  printable,
}: {
  invoiceId: string
  canRecord: boolean
  credit: number
  contexts: { record: RunContext; payout: RunContext; offset: RunContext; print: RunContext }
  /** Strg+K prints the receipt of the latest write-off that still stands. */
  printable: boolean
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  const actions = createInvoiceSettlementActions(t)
  usePublishCurrentRecordActions('invoice', record, canRecord ? [actions.recordTransfer] : [], contexts.record, access, '')
  usePublishCurrentRecordActions('invoice', record, credit > 0 ? [actions.payoutCredit] : [], contexts.payout, access, '')
  usePublishCurrentRecordActions('invoice', record, credit > 0 ? [actions.offsetCredit] : [], contexts.offset, access, '')
  usePublishCurrentRecordActions('invoice', record, printable ? [actions.printWriteOffReceipt] : [], contexts.print, access, '')
  const entries = [
    { show: credit > 0, action: actions.payoutCredit, context: contexts.payout, outline: true },
    { show: credit > 0, action: actions.offsetCredit, context: contexts.offset, outline: true },
    { show: canRecord, action: actions.recordTransfer, context: contexts.record, outline: false },
  ]
  return (
    <div className="flex flex-wrap items-center gap-2">
      {entries
        .filter((entry) => entry.show)
        .map((entry) => (
          <RegistryActionButton
            key={entry.action.id}
            action={entry.action}
            record={record}
            runContext={entry.context}
            access={access}
            size="sm"
            variant={entry.outline ? 'outline' : undefined}
            className="max-sm:min-h-11"
          />
        ))}
    </div>
  )
}

type DialogsProps = {
  invoiceId: string
  outstanding: number | undefined
  canRecord: boolean
  credit: number
  canReverse: boolean
  open: { record: boolean; payout: boolean; offset: boolean }
  setOpen: { record: (open: boolean) => void; payout: (open: boolean) => void; offset: (open: boolean) => void }
  reversing: Reversing | null
  onCloseReverse: () => void
}

function CardDialogs({ invoiceId, outstanding, canRecord, credit, canReverse, open, setOpen, reversing, onCloseReverse }: DialogsProps) {
  return (
    <>
      {canRecord ? (
        <RecordTransferDialog invoiceId={invoiceId} outstanding={outstanding} open={open.record} onOpenChange={setOpen.record} />
      ) : null}
      {credit > 0 ? (
        <>
          <PayoutCreditDialog invoiceId={invoiceId} credit={credit} open={open.payout} onOpenChange={setOpen.payout} />
          <OffsetCreditDialog invoiceId={invoiceId} credit={credit} open={open.offset} onOpenChange={setOpen.offset} />
        </>
      ) : null}
      {canReverse ? (
        <ReverseTransferDialog
          invoiceId={invoiceId}
          paymentId={reversing && !reversing.credit ? reversing.id : null}
          onClose={onCloseReverse}
        />
      ) : null}
      {canReverse && reversing?.credit ? (
        <ReverseCreditDialog invoiceId={invoiceId} paymentId={reversing.id} onClose={onCloseReverse} />
      ) : null}
    </>
  )
}

function InvoicePaymentsCardLoaded({ payments, invoiceId, outstanding, canRecord, credit, canReverse, receipt }: LoadedProps) {
  const { t } = useTranslation('finance')
  const [recordOpen, setRecordOpen] = useState(false)
  const [payoutOpen, setPayoutOpen] = useState(false)
  const [offsetOpen, setOffsetOpen] = useState(false)
  const [reversing, setReversing] = useState<Reversing | null>(null)
  const [printing, setPrinting] = useState<WriteOff | null>(null)
  const standing = payments.find((item) => item.writeOff && !item.writeOff.reversed)?.writeOff
  const printReceipt = (writeOff: WriteOff) => {
    // The sheet has to be in the document before the print dialog reads it.
    flushSync(() => setPrinting(writeOff))
    window.print()
  }
  const contexts = useMemo(
    () => ({
      record: { run: () => setRecordOpen(true) },
      payout: { run: () => setPayoutOpen(true) },
      offset: { run: () => setOffsetOpen(true) },
    }),
    [],
  )
  const printContext = { run: () => standing && printReceipt(standing) }
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base font-semibold">{t('settlement.payments.title')}</CardTitle>
        <CardActions
          invoiceId={invoiceId}
          canRecord={canRecord}
          credit={credit}
          contexts={{ ...contexts, print: printContext }}
          printable={Boolean(standing)}
        />
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {payments.map((item) => (
            <PaymentRow
              key={item.id}
              item={item}
              invoiceId={invoiceId}
              onPrint={printReceipt}
              onReverse={canReverse ? setReversing : undefined}
            />
          ))}
        </ul>
      </CardContent>
      {printing ? <WriteOffReceiptPrintSheet writeOff={printing} {...receipt} /> : null}
      <CardDialogs
        invoiceId={invoiceId}
        outstanding={outstanding}
        canRecord={canRecord}
        credit={credit}
        canReverse={canReverse}
        open={{ record: recordOpen, payout: payoutOpen, offset: offsetOpen }}
        setOpen={{ record: setRecordOpen, payout: setPayoutOpen, offset: setOffsetOpen }}
        reversing={reversing}
        onCloseReverse={() => setReversing(null)}
      />
    </Card>
  )
}
