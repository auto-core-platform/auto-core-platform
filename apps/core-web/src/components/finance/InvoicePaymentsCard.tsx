import { useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInvoiceSettlementActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { RecordTransferDialog, ReverseTransferDialog } from '@/components/finance/TransferPaymentDialogs'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { BankPaymentHistoryItem, SettlementResponse } from '@/api/useInvoiceSettlement'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'

function paymentSourceLabel(item: BankPaymentHistoryItem, t: TFunction<'finance'>): string {
  if (item.method === 'CASH') return t('settlement.methodCash')
  if (item.method === 'CARD') return t('settlement.methodCard')
  return item.manual ? t('settlement.payments.sourceTransfer') : t('settlement.payments.sourceBank')
}

function PaymentRow({
  item,
  onReverse,
}: {
  item: BankPaymentHistoryItem
  onReverse: ((paymentId: string) => void) | undefined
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
          onClick={() => onReverse(item.id)}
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
}

/**
 * Payment history of an invoice: date, amount, source, internal reference and status; never payer data (AUT-2633).
 * Also the place to record a bank transfer without a statement and to reverse it (AUT-2640).
 */
export function InvoicePaymentsCard({ settlement, invoiceId, invoiceStatus }: CardProps) {
  const access = useAccess()
  const payments = settlement?.bankPayments ?? []
  const outstanding = settlement?.outstanding === undefined ? undefined : Number(settlement.outstanding)
  const canRecord =
    can(access, 'invoice.transfer.record') &&
    isSettleableStatus(invoiceStatus) &&
    (outstanding === undefined || outstanding > 0)
  // No settlement data (role without read right) and nothing to record: no card instead of an empty one.
  if (payments.length === 0 && !canRecord) return null
  return (
    <FinanceLocaleGate>
      <InvoicePaymentsCardLoaded
        payments={payments}
        invoiceId={invoiceId}
        outstanding={outstanding}
        canRecord={canRecord}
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
  canReverse: boolean
}

function InvoicePaymentsCardLoaded({ payments, invoiceId, outstanding, canRecord, canReverse }: LoadedProps) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [recordOpen, setRecordOpen] = useState(false)
  const [reversing, setReversing] = useState<string | null>(null)
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  const action = createInvoiceSettlementActions(t).recordTransfer
  const runContext = useMemo(() => ({ run: () => setRecordOpen(true) }), [])
  usePublishCurrentRecordActions('invoice', record, canRecord ? [action] : [], runContext, access, '')
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base font-semibold">{t('settlement.payments.title')}</CardTitle>
        {canRecord ? (
          <RegistryActionButton
            action={action}
            record={record}
            runContext={runContext}
            access={access}
            size="sm"
            className="max-sm:min-h-11"
          />
        ) : null}
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {payments.map((item) => (
            <PaymentRow key={item.id} item={item} onReverse={canReverse ? setReversing : undefined} />
          ))}
        </ul>
      </CardContent>
      {canRecord ? (
        <RecordTransferDialog
          invoiceId={invoiceId}
          outstanding={outstanding}
          open={recordOpen}
          onOpenChange={setRecordOpen}
        />
      ) : null}
      {canReverse ? (
        <ReverseTransferDialog invoiceId={invoiceId} paymentId={reversing} onClose={() => setReversing(null)} />
      ) : null}
    </Card>
  )
}
