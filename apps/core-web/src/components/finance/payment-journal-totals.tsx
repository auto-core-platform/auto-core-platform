import { useTranslation } from 'react-i18next'
import type { PaymentJournalSummary } from '@/api/payment-journal'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCurrency } from '@/lib/utils'

const TILES = [
  ['CASH', 'cash'],
  ['CARD', 'card'],
  ['BANK_TRANSFER', 'bankTransfer'],
  ['CREDIT_REFUND', 'payout'],
] as const

/** Totals per type and in total for the whole filter, one block per currency. */
export function PaymentJournalTotals({ summary }: { summary: PaymentJournalSummary | undefined }) {
  const { t } = useTranslation('finance')
  if (!summary) return <Skeleton className='h-16 w-full' />
  return (
    <section aria-label={t('paymentJournal.totals.region')} className='space-y-3' data-testid='payment-journal-totals'>
      {summary.totals.map((totals) => {
        const money = (value: string) => formatCurrency(Number(value), totals.currency)
        return (
          <div key={totals.currency}>
            <dl className='grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-5'>
              {TILES.map(([method, field]) => (
                <div key={method}>
                  <dt className='text-sm text-muted-foreground'>{t(`paymentJournal.methods.${method}`)}</dt>
                  <dd className='text-lg font-semibold tabular-nums' data-testid={`journal-total-${field}-${totals.currency}`}>
                    {money(totals[field])}
                  </dd>
                </div>
              ))}
              <div>
                <dt className='text-sm font-medium'>{t('paymentJournal.totals.total')}</dt>
                <dd className='text-2xl font-semibold tabular-nums' data-testid={`journal-total-${totals.currency}`}>
                  {money(totals.total)}
                </dd>
              </div>
            </dl>
            {Number(totals.offset) !== 0 ? (
              <p className='text-xs text-muted-foreground'>{t('paymentJournal.totals.offset', { amount: money(totals.offset) })}</p>
            ) : null}
          </div>
        )
      })}
    </section>
  )
}
