import { useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createInvoiceSettlementActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { OffsetCreditDialog, PayoutCreditDialog, ReverseCreditDialog } from '@/components/finance/CreditMovementDialogs'
import {
  RecordTransferDialog,
  ReverseExternalSettlementDialog,
  ReverseTransferDialog,
} from '@/components/finance/TransferPaymentDialogs'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { BankPaymentHistoryItem, SettlementResponse } from '@/api/useInvoiceSettlement'
import { InvoiceWriteOffDetails, WriteOffReceiptPrintSheet, type WriteOff } from '@/components/finance/InvoiceWriteOff'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { bankTransactionHref, useCanOpenBank } from '@/lib/bank-transaction-links'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'

function paymentSourceLabel(item: BankPaymentHistoryItem, t: TFunction<'finance'>): string {
  if (item.deposit) return t('settlement.payments.sourceDeposit')
  if (item.method === 'CASH') return t('settlement.methodCash')
  if (item.method === 'CARD') return t('settlement.methodCard')
  if (item.method === 'CREDIT_REFUND') {
    const way = item.payoutWay ? t(`settlement.credit.ways.${item.payoutWay as 'CASH'}`) : t('settlement.credit.wayNotRecorded')
    return `${t('settlement.credit.sourcePayout')} (${way})`
  }
  if (item.method === 'CREDIT_OFFSET') return t('settlement.credit.sourceOffset')
  if (item.method === 'TRADE_IN_OFFSET') return t('settlement.payments.sourceTradeIn')
  if (item.method === 'PURCHASE_OFFSET') return t('settlement.payments.sourcePurchaseOffset')
  return item.manual ? t('settlement.payments.sourceTransfer') : t('settlement.payments.sourceBank')
}

/** The payment's source; a bank allocation links to exactly its transaction (AUT-2931). */
function PaymentSource({ item }: { item: BankPaymentHistoryItem }) {
  const { t } = useTranslation('finance')
  const label = paymentSourceLabel(item, t)
  if (!item.bankTransactionId) return <span className="text-muted-foreground">{label}</span>
  return <BankTransactionLink id={item.bankTransactionId} status={item.bankTransactionStatus} label={label} />
}

function BankTransactionLink({ id, status, label }: { id: string; status: string | null | undefined; label: string }) {
  const access = useAccess()
  if (!useCanOpenBank(access)) return <span className="text-muted-foreground">{label}</span>
  return (
    <Link
      to={bankTransactionHref(id, status)}
      className="inline-flex min-h-11 min-w-11 items-center font-medium text-primary underline underline-offset-4"
    >
      {label}
    </Link>
  )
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

/** A cash or card payment with an external receipt that is still booked (AUT-3319). */
function isExternalSettlement(item: BankPaymentHistoryItem): boolean {
  return item.status === 'SETTLED_EXTERNAL'
}

/** The Storno of this row the user may open, if any. */
function rowReversal(item: BankPaymentHistoryItem, reverse: ReverseHandlers) {
  if (isExternalSettlement(item)) {
    const open = reverse.external
    return open && { testId: 'reverse-settlement', actionId: ENTITY_ACTION_IDS.invoiceReverseSettlement, run: () => open(item.id) }
  }
  if (item.viaRegister) return undefined
  const open = reverse.manual
  if (!open || !item.manual || item.status === 'REVERSED') return undefined
  return {
    testId: 'reverse-transfer',
    actionId: undefined,
    run: () => open({ id: item.id, credit: isCreditMovement(item), day: item.bookingDate?.slice(0, 10) }),
  }
}

/** Why a row was reversed and, for cash and card payments, by whom. */
function ReversalNote({ item, reason }: { item: BankPaymentHistoryItem; reason: string }) {
  const { t } = useTranslation('finance')
  return (
    <span className="basis-full text-xs text-muted-foreground">
      {[
        t('settlement.payments.reversalReason', { reason }),
        item.reversedByName ? t('settlement.payments.reversedBy', { name: item.reversedByName }) : null,
      ]
        .filter(Boolean)
        .join(' · ')}
    </span>
  )
}

type PaymentRowProps = {
  item: BankPaymentHistoryItem
  reverse: ReverseHandlers
  invoiceId: string
  onPrint: (writeOff: WriteOff) => void
}

function PaymentRow({ item, reverse, invoiceId, onPrint }: PaymentRowProps) {
  const { t, i18n } = useTranslation('finance')
  const reversed = item.status === 'REVERSED'
  const reversal = rowReversal(item, reverse)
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
      <PaymentSource item={item} />
      <span className="min-w-0 break-all text-muted-foreground">{item.reference ?? '–'}</span>
      <StatusBadge
        status={item.status}
        label={reversed ? t('settlement.payments.reversed') : t('settlement.payments.booked')}
      />
      {item.writeOff ? <WriteOffBlock writeOff={item.writeOff} invoiceId={invoiceId} onPrint={onPrint} /> : null}
      {reversed && item.reversalReason ? <ReversalNote item={item} reason={item.reversalReason} /> : null}
      {reversal ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-sm:min-h-11"
          data-testid={reversal.testId}
          data-action-id={reversal.actionId}
          onClick={reversal.run}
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
        canReverseExternal={can(access, 'fiscal_receipt.cancel')}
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
  /** Storno of external cash/card payments (admins only). */
  canReverseExternal: boolean
}

type Reversing = { id: string; credit: boolean; day?: string }

type ReverseHandlers = {
  manual: ((payment: Reversing) => void) | undefined
  external: ((paymentId: string) => void) | undefined
}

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

/** The transfer the reversal dialog is open for, with the earliest day it can be booked on. */
function transferReversal(reversing: Reversing | null) {
  if (!reversing || reversing.credit) return { paymentId: null }
  return { paymentId: reversing.id, paymentDay: reversing.day }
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
          {...transferReversal(reversing)}
          onClose={onCloseReverse}
        />
      ) : null}
      {canReverse && reversing?.credit ? (
        <ReverseCreditDialog invoiceId={invoiceId} paymentId={reversing.id} onClose={onCloseReverse} />
      ) : null}
    </>
  )
}

/** Receipt number, amount and method, so the user sees which payment the Storno hits. */
function reversalSubject(item: BankPaymentHistoryItem, t: TFunction<'finance'>): string {
  return [item.reference, formatCurrency(Number(item.amount)), paymentSourceLabel(item, t)].filter(Boolean).join(' · ')
}

/**
 * Dialog state of the external Storno. Strg+K offers it only while exactly one external payment is booked:
 * with split payments (AUT-3318) the palette cannot say which one is meant, so the row buttons decide.
 */
function useExternalReversal(invoiceId: string, payments: BankPaymentHistoryItem[], allowed: boolean) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [paymentId, setPaymentId] = useState<string | null>(null)
  const booked = allowed ? payments.filter(isExternalSettlement) : []
  const targetId = booked.length === 1 ? booked[0].id : undefined
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  const context = useMemo(() => ({ run: () => setPaymentId(targetId ?? null) }), [targetId])
  const action = createInvoiceSettlementActions(t).reverseSettlement
  usePublishCurrentRecordActions('invoice', record, targetId ? [action] : [], context, access, '')
  const selected = payments.find((item) => item.id === paymentId)
  const subject = selected && reversalSubject(selected, t)
  return { paymentId, subject, open: allowed ? setPaymentId : undefined, close: () => setPaymentId(null) }
}

function InvoicePaymentsCardLoaded({
  payments,
  invoiceId,
  outstanding,
  canRecord,
  credit,
  canReverse,
  canReverseExternal,
  receipt,
}: LoadedProps) {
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
  const external = useExternalReversal(invoiceId, payments, canReverseExternal)
  const reverse: ReverseHandlers = { manual: canReverse ? setReversing : undefined, external: external.open }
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
            <PaymentRow key={item.id} item={item} reverse={reverse} invoiceId={invoiceId} onPrint={printReceipt} />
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
      {canReverseExternal ? (
        <ReverseExternalSettlementDialog
          invoiceId={invoiceId}
          paymentId={external.paymentId}
          subject={external.subject}
          onClose={external.close}
        />
      ) : null}
    </Card>
  )
}
