import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import type { ReceivablesSummary } from '@/api/receivables'
import { RECEIVABLE_BUCKETS, type ReceivableBucket } from '@/lib/receivables-filter'
import { cn, formatCurrency } from '@/lib/utils'

type Props = {
  summary: ReceivablesSummary | undefined
  isPending: boolean
  isError: boolean
  activeBucket: ReceivableBucket | undefined
  onBucketChange: (bucket: ReceivableBucket | undefined) => void
}

/** Header figures and the aging buckets. Every figure is the API's; a bucket click is the filter. */
export function ReceivablesSummaryHeader({ summary, isPending, isError, activeBucket, onBucketChange }: Props) {
  const { t } = useTranslation('finance')
  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('receivables.summaryFailed')}
      </p>
    )
  }
  const bucketOf = (bucket: ReceivableBucket) => summary?.buckets.find((entry) => entry.bucket === bucket)
  return (
    <section aria-label={t('receivables.summary.region')} className='space-y-3' data-testid='receivables-summary'>
      <dl className='flex flex-wrap gap-x-8 gap-y-2'>
        <div>
          <dt className='text-sm text-muted-foreground'>{t('receivables.summary.total')}</dt>
          <dd className='text-2xl font-semibold tabular-nums' data-testid='receivables-total-outstanding'>
            {isPending || !summary ? <Skeleton className='h-8 w-28' /> : formatCurrency(Number(summary.totalOutstanding))}
          </dd>
        </div>
        <div>
          <dt className='text-sm text-muted-foreground'>{t('receivables.summary.overdue')}</dt>
          <dd className='text-2xl font-semibold tabular-nums text-destructive' data-testid='receivables-total-overdue'>
            {isPending || !summary ? <Skeleton className='h-8 w-28' /> : formatCurrency(Number(summary.totalOverdue))}
          </dd>
        </div>
        {summary && Number(summary.totalDisputed) > 0 ? (
          <div>
            <dt className='text-sm text-muted-foreground'>{t('receivables.summary.disputed')}</dt>
            <dd className='text-2xl font-semibold tabular-nums' data-testid='receivables-total-disputed'>
              {formatCurrency(Number(summary.totalDisputed))}
            </dd>
          </div>
        ) : null}
        {summary && summary.creditInvoiceCount > 0 ? (
          <div>
            <dt className='text-sm text-muted-foreground'>{t('receivables.summary.credit')}</dt>
            <dd className='text-2xl font-semibold tabular-nums' data-testid='receivables-total-credit'>
              {formatCurrency(Number(summary.totalCustomerCredit))}
            </dd>
          </div>
        ) : null}
      </dl>
      {summary && summary.nonEurInvoiceCount > 0 ? (
        <p className='text-xs text-muted-foreground'>{t('receivables.summary.nonEur', { count: summary.nonEurInvoiceCount })}</p>
      ) : null}
      <ul className='grid grid-cols-2 gap-2 sm:grid-cols-5'>
        {RECEIVABLE_BUCKETS.map((bucket) => {
          const entry = bucketOf(bucket)
          const active = activeBucket === bucket
          return (
            <li key={bucket}>
              <Button
                type='button'
                variant={active ? 'default' : 'outline'}
                aria-pressed={active}
                data-testid={`receivables-bucket-${bucket}`}
                className={cn('h-auto min-h-11 w-full flex-col items-start gap-0.5 px-3 py-2 text-left')}
                onClick={() => onBucketChange(active ? undefined : bucket)}
              >
                <span className='text-xs font-normal'>{t(`receivables.buckets.${bucket}`)}</span>
                <span className='text-base font-semibold tabular-nums'>
                  {entry ? formatCurrency(Number(entry.outstanding)) : '–'}
                </span>
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
