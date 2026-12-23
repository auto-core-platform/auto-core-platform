import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate, formatPercent } from '@/lib/format'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { cn } from '@/lib/utils'
import { skontoUrgency, type SkontoUrgency } from './skonto-urgency'

function UrgencyNote({ urgency }: { urgency: SkontoUrgency }) {
  const { t } = useTranslation('finance')
  if (urgency === 'running') return null
  if (urgency === 'today') return <span>{t('payables.skonto.today')}</span>
  if (urgency === 'tomorrow') return <span>{t('payables.skonto.tomorrow')}</span>
  return <span>{t('payables.skonto.expired')}</span>
}

/**
 * "26.12.2026 · 2 % = 60,00 €" (AUT-2766). The amount is the server's; expired deadlines are grey and say so,
 * today and tomorrow are highlighted and named, so neither relies on colour.
 */
export function PayablesSkontoCell({ bill }: { bill: PurchaseInvoice }) {
  const { t } = useTranslation(['finance', 'common'])
  const day = bill.skonto_deadline?.slice(0, 10)
  const deadline = parseLocalDate(day)
  if (!day || !deadline) return <span>{t('common:placeholders.missing')}</span>
  const urgency = skontoUrgency(day, formatLocalDateInZone(new Date(), 'Europe/Vienna'))
  const soon = urgency === 'today' || urgency === 'tomorrow'
  const partPaid = urgency !== 'expired' && !bill.skonto_amount && Number(bill.paid_amount) > 0

  return (
    <div
      data-testid='payable-skonto'
      data-urgency={urgency}
      className={cn(
        'flex flex-wrap items-baseline gap-x-1',
        soon && 'w-fit rounded-md border border-warning/40 bg-warning/15 px-2 py-1 font-semibold',
        urgency === 'expired' && 'text-muted-foreground',
      )}
    >
      <span data-csv-part='deadline'>{formatDate(deadline)}</span>
      {bill.skonto_percent ? (
        <>
          <span aria-hidden='true'>·</span>
          <span data-csv-part='rate'>{formatPercent(Number(bill.skonto_percent), { maximumFractionDigits: 2 })}</span>
        </>
      ) : null}
      {bill.skonto_amount ? (
        <>
          <span aria-hidden='true'>=</span>
          <span data-csv-part='amount'>{formatCurrency(bill.skonto_amount)}</span>
        </>
      ) : null}
      {urgency !== 'running' || partPaid ? <span aria-hidden='true'>·</span> : null}
      <UrgencyNote urgency={urgency} />
      {partPaid ? <span>{t('payables.skonto.partPaid')}</span> : null}
    </div>
  )
}
