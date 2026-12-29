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
import { ReverseCreditDialog } from '@/components/finance/CreditMovementDialogs'
import {
  ReverseExternalSettlementDialog,
  ReverseTransferDialog,
} from '@/components/finance/TransferPaymentDialogs'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { BankPaymentHistoryItem, SettlementPaymentSummary, SettlementResponse } from '@/api/useInvoiceSettlement'
import { InvoiceWriteOffDetails, WriteOffReceiptPrintSheet, type WriteOff } from '@/components/finance/InvoiceWriteOff'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { bankTransactionHref, useCanOpenBank } from '@/lib/bank-transaction-links'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'
import { cn } from '@/lib/utils'

const SOURCE_BY_METHOD = {
  CASH: 'settlement.methodCash',
  CARD: 'settlement.methodCard',
  CREDIT_OFFSET: 'settlement.credit.sourceOffset',
  TRADE_IN_OFFSET: 'settlement.payments.sourceTradeIn',
  PURCHASE_OFFSET: 'settlement.payments.sourcePurchaseOffset',
} as const

function payoutLabel(payoutWay: BankPaymentHistoryItem['payoutWay'], t: TFunction<'finance'>): string {
  const way = payoutWay ? t(`settlement.credit.ways.${payoutWay as 'CASH'}`) : t('settlement.credit.wayNotRecorded')
  return `${t('settlement.credit.sourcePayout')} (${way})`
}

function paymentSourceLabel({ deposit, method, payoutWay, manual }: BankPaymentHistoryItem, t: TFunction<'finance'>): string {
  if (deposit) return t('settlement.payments.sourceDeposit')
  if (method === 'CREDIT_REFUND') return payoutLabel(payoutWay, t)
  if (method && method in SOURCE_BY_METHOD) return t(SOURCE_BY_METHOD[method as keyof typeof SOURCE_BY_METHOD])
  return t(manual ? 'settlement.payments.sourceTransfer' : 'settlement.payments.sourceBank')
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
      className="inline-flex items-center text-primary underline-offset-4 hover:underline max-sm:min-h-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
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
    <div className="flex flex-wrap items-center justify-between gap-2">
      <InvoiceWriteOffDetails writeOff={writeOff} />
      {writeOff.reversed ? null : (
        <RegistryActionButton
          action={createInvoiceSettlementActions(t).printWriteOffReceipt}
          record={record}
          runContext={{ run: () => onPrint(writeOff) }}
          access={access}
          size="sm"
          variant="outline"
          className={SIDE_ACTION}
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
    <p className="text-xs text-muted-foreground">
      {[
        t('settlement.payments.reversalReason', { reason }),
        item.reversedByName ? t('settlement.payments.reversedBy', { name: item.reversedByName }) : null,
      ]
        .filter(Boolean)
        .join(' · ')}
    </p>
  )
}

type PaymentRowProps = {
  item: BankPaymentHistoryItem
  /** The receipt and who recorded it, known for the latest cash or card payment. */
  latest: SettlementPaymentSummary | null
  reverse: ReverseHandlers
  invoiceId: string
  onPrint: (writeOff: WriteOff) => void
}

/** "Kassenbeleg K-1 vom 28.12.2026 · erfasst von …"; a payment without a cash receipt shows its reference instead. */
function usePaymentDetails(payment: SettlementPaymentSummary | null, reference?: string | null) {
  const { t, i18n } = useTranslation('finance')
  if (!payment) return null
  const { externalReceiptNumber: number, externalReceiptDate: day, recordedByName: name } = payment
  const receipt = number && day ? t('settlement.receiptOf', { number, date: formatIsoDateOnlyLocalized(day, i18n.language) }) : null
  return [receipt ?? reference, name ? t('settlement.recordedBy', { name }) : null].filter(Boolean).join(' · ') || null
}

function RowEnd({ item, reverse }: Pick<PaymentRowProps, 'item' | 'reverse'>) {
  const { t } = useTranslation('finance')
  if (item.status === 'REVERSED') return <StatusBadge status={item.status} label={t('settlement.payments.reversed')} />
  const reversal = rowReversal(item, reverse)
  if (!reversal) return null
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={SIDE_ACTION}
      data-testid={reversal.testId}
      data-action-id={reversal.actionId}
      onClick={reversal.run}
    >
      {t('settlement.payments.reverse')}
    </Button>
  )
}

function PaymentRow({ item, latest, reverse, invoiceId, onPrint }: PaymentRowProps) {
  const { i18n } = useTranslation('finance')
  const details = usePaymentDetails(latest, item.reference)
  const reversed = item.status === 'REVERSED'
  return (
    <li className="space-y-1 py-2" data-testid="invoice-payment-row">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0">
          {item.bookingDate ? formatIsoDateOnlyLocalized(item.bookingDate, i18n.language) : '–'} · <PaymentSource item={item} />
        </span>
        <span className={cn('shrink-0 font-medium tabular-nums', reversed && 'text-muted-foreground line-through')}>
          {formatCurrency(Number(item.amount))}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 break-words text-xs text-muted-foreground" data-testid={details ? 'settlement-payment-details' : undefined}>
          {details ?? item.reference}
        </span>
        <RowEnd item={item} reverse={reverse} />
      </div>
      {item.writeOff ? <WriteOffBlock writeOff={item.writeOff} invoiceId={invoiceId} onPrint={onPrint} /> : null}
      {reversed && item.reversalReason ? <ReversalNote item={item} reason={item.reversalReason} /> : null}
    </li>
  )
}

/** A cash or card payment that waits for its signature is not in the history yet. */
function UnsignedPayment({ payment }: { payment: SettlementPaymentSummary }) {
  const { t } = useTranslation('finance')
  const details = usePaymentDetails(payment)
  return (
    <div className="space-y-1 border-t py-2 first:border-t-0">
      <div className="flex items-center justify-between gap-2">
        <StatusBadge status={payment.status} label={t('settlement.paymentBadge', { status: formatStatusLabel(payment.status) })} />
        <span className="font-medium tabular-nums">{formatCurrency(Number(payment.amount))}</span>
      </div>
      <p className="text-xs text-muted-foreground" data-testid="settlement-payment-details">
        {[payment.method === 'CASH' ? t('settlement.methodCash') : t('settlement.methodCard'), details].filter(Boolean).join(' · ')}
      </p>
    </div>
  )
}

type RowsProps = {
  settlement: SettlementResponse | undefined
  /** Number and customer are named on the printed write-off receipt. */
  invoice: { id: string; invoice_number?: string | null }
  customerName: string
}

type Reversing = { id: string; credit: boolean; day?: string }

type ReverseHandlers = {
  manual: ((payment: Reversing) => void) | undefined
  external: ((paymentId: string) => void) | undefined
}

/** The transfer the reversal dialog is open for, with the earliest day it can be booked on. */
function transferReversal(reversing: Reversing | null) {
  if (!reversing || reversing.credit) return { paymentId: null }
  return { paymentId: reversing.id, paymentDay: reversing.day }
}

function ReverseDialogs({ invoiceId, reversing, onClose }: { invoiceId: string; reversing: Reversing | null; onClose: () => void }) {
  return (
    <>
      <ReverseTransferDialog invoiceId={invoiceId} {...transferReversal(reversing)} onClose={onClose} />
      {reversing?.credit ? <ReverseCreditDialog invoiceId={invoiceId} paymentId={reversing.id} onClose={onClose} /> : null}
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

/** Cmd+K prints the receipt of the latest write-off that still stands. */
function useWriteOffPrint(invoiceId: string, payments: readonly BankPaymentHistoryItem[]) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [printing, setPrinting] = useState<WriteOff | null>(null)
  const print = (writeOff: WriteOff) => {
    // The sheet has to be in the document before the print dialog reads it.
    flushSync(() => setPrinting(writeOff))
    window.print()
  }
  const standing = payments.find((item) => item.writeOff && !item.writeOff.reversed)?.writeOff
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  const context = { run: () => standing && print(standing) }
  usePublishCurrentRecordActions('invoice', record, standing ? [createInvoiceSettlementActions(t).printWriteOffReceipt] : [], context, access, '')
  return { printing, print }
}

/** The payment a row can say more about; one that the history leaves out stands on its own. */
function latestPayment(settlement: SettlementResponse | undefined) {
  const latest = settlement?.payment ?? null
  const isListed = Boolean(settlement?.bankPayments?.some((item) => item.id === latest?.id))
  return { latest, unlisted: isListed ? null : latest }
}

/**
 * Booked payments of an invoice: date, amount, source, internal reference; never payer data (AUT-2633). Each one can be
 * reversed from its row (AUT-2640, AUT-3319).
 */
export function InvoicePaymentRows({ settlement, invoice, customerName }: RowsProps) {
  const access = useAccess()
  const payments = settlement?.bankPayments ?? []
  const canReverse = can(access, 'invoice.transfer.reverse')
  const canReverseExternal = can(access, 'fiscal_receipt.cancel')
  const [reversing, setReversing] = useState<Reversing | null>(null)
  const { printing, print } = useWriteOffPrint(invoice.id, payments)
  const external = useExternalReversal(invoice.id, payments, canReverseExternal)
  const reverse: ReverseHandlers = { manual: canReverse ? setReversing : undefined, external: external.open }
  const { latest, unlisted } = latestPayment(settlement)
  return (
    <>
      {unlisted ? <UnsignedPayment payment={unlisted} /> : null}
      {payments.length > 0 ? (
        <ul className="divide-y border-t first:border-t-0">
          {payments.map((item) => (
            <PaymentRow key={item.id} item={item} latest={item.id === latest?.id ? latest : null} reverse={reverse} invoiceId={invoice.id} onPrint={print} />
          ))}
        </ul>
      ) : null}
      {printing ? <WriteOffReceiptPrintSheet writeOff={printing} invoiceNumber={invoice.invoice_number ?? ''} customerName={customerName} /> : null}
      {canReverse ? <ReverseDialogs invoiceId={invoice.id} reversing={reversing} onClose={() => setReversing(null)} /> : null}
      {canReverseExternal ? (
        <ReverseExternalSettlementDialog invoiceId={invoice.id} paymentId={external.paymentId} subject={external.subject} onClose={external.close} />
      ) : null}
    </>
  )
}
