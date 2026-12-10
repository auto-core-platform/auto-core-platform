import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useCustomerReceivablesSummary } from '@/api/receivables'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { InfoHint } from '@/components/ui/info-hint'
import { canReadReceivables } from '@/lib/receivables-access'
import { formatCurrency } from '@/lib/utils'

/** Customer credit as a number; absent or non-positive amounts mean no credit. */
export function parseCustomerCredit(amount: string | null | undefined): number {
  const value = Number(amount)
  return Number.isFinite(value) && value > 0 ? value : 0
}

type Props = {
  /** Decimal string from the API (`customer_credit_amount`). */
  amount: string | null | undefined
  className?: string
}

/** "Guthaben Kunde: x €" with the refund hint; renders nothing without credit. */
export function CustomerCreditNotice({ amount, className }: Props) {
  if (parseCustomerCredit(amount) <= 0) return null
  return (
    <FinanceLocaleGate>
      <CustomerCreditNoticeLoaded amount={amount} className={className} />
    </FinanceLocaleGate>
  )
}

function CustomerCreditNoticeLoaded({ amount, className }: Props) {
  const { t } = useTranslation('finance')
  return (
    <div
      className={['flex items-center gap-2 rounded-md border px-3 py-2 text-sm', className].filter(Boolean).join(' ')}
      data-testid='customer-credit-notice'
    >
      <span className='font-medium'>{t('customerCredit.label')}</span>
      <span className='font-semibold tabular-nums'>{formatCurrency(parseCustomerCredit(amount))}</span>
      <InfoHint label={t('customerCredit.noteLabel')}>{t('customerCredit.note')}</InfoHint>
    </div>
  )
}

/** Customer file: the credit comes with the receivables summary, so it needs the receivables permission and the caller's sites. */
export function CustomerReceivablesCredit({ customerId }: { customerId: string }) {
  const access = useAccess()
  const summary = useCustomerReceivablesSummary(customerId, canReadReceivables(access))
  return <CustomerCreditNotice amount={summary.data?.customerCredit} />
}
