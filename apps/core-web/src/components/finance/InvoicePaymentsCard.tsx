import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { BankPaymentHistoryItem, SettlementResponse } from '@/api/useInvoiceSettlement'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'

function PaymentRow({ item }: { item: BankPaymentHistoryItem }) {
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
      <span className="text-muted-foreground">{item.method === 'CASH'
          ? t('settlement.methodCash')
          : item.method === 'CARD'
            ? t('settlement.methodCard')
            : t('settlement.payments.sourceBank')}</span>
      <span className="min-w-0 break-all text-muted-foreground">{item.reference ?? '–'}</span>
      <StatusBadge
        status={item.status}
        label={reversed ? t('settlement.payments.reversed') : t('settlement.payments.booked')}
      />
    </li>
  )
}

/** Payment history of an invoice: date, amount, source, internal reference and status; never payer data (AUT-2633). */
export function InvoicePaymentsCard({ settlement }: { settlement: SettlementResponse | undefined }) {
  // No settlement data (role without read right) or no payments yet: no card instead of an empty one.
  const payments = settlement?.bankPayments ?? []
  if (payments.length === 0) return null
  return (
    <FinanceLocaleGate>
      <InvoicePaymentsCardLoaded payments={payments} />
    </FinanceLocaleGate>
  )
}

function InvoicePaymentsCardLoaded({ payments }: { payments: BankPaymentHistoryItem[] }) {
  const { t } = useTranslation('finance')
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('settlement.payments.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {payments.map((item) => (
            <PaymentRow key={item.id} item={item} />
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
