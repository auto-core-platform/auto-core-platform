import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  PAYMENT_JOURNAL_METHODS,
  hasPaymentJournalFilter,
  withPeriodEnd,
  type PaymentJournalFilter,
} from '@/lib/payment-journal-filter'

const ALL = 'all'

type Props = {
  filter: PaymentJournalFilter
  /** Period the server used; fills the date fields while the filter means "today". */
  shown: { from: string; to: string } | undefined
  sites: readonly { id: string; name: string }[]
  onChange: (filter: PaymentJournalFilter) => void
}

export function PaymentJournalFilterBar({ filter, shown, sites, onChange }: Props) {
  const { t } = useTranslation('finance')
  return (
    <div role='group' aria-label={t('paymentJournal.filters.region')} className='flex flex-wrap items-end gap-2'>
      {(['from', 'to'] as const).map((end) => (
        <div key={end} className='w-full sm:w-44'>
          <span className='text-xs text-muted-foreground'>{t(`paymentJournal.filters.${end}`)}</span>
          <DateField
            value={filter[end] ?? shown?.[end] ?? ''}
            onChange={(value) => onChange(withPeriodEnd(filter, shown, end, value))}
            aria-label={t(`paymentJournal.filters.${end}`)}
          />
        </div>
      ))}
      <Select
        value={filter.dateBasis ?? 'recorded'}
        onValueChange={(value) => onChange({ ...filter, dateBasis: value === 'value' ? 'value' : undefined })}
      >
        <SelectTrigger className='min-h-11 w-full sm:w-48' aria-label={t('paymentJournal.filters.dateBasis')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value='recorded'>{t('paymentJournal.filters.recorded')}</SelectItem>
          <SelectItem value='value'>{t('paymentJournal.filters.value')}</SelectItem>
        </SelectContent>
      </Select>
      <Select
        value={filter.method ?? ALL}
        onValueChange={(value) => onChange({ ...filter, method: PAYMENT_JOURNAL_METHODS.find((method) => method === value) })}
      >
        <SelectTrigger className='min-h-11 w-full sm:w-52' aria-label={t('paymentJournal.filters.method')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('paymentJournal.filters.allMethods')}</SelectItem>
          {PAYMENT_JOURNAL_METHODS.map((method) => (
            <SelectItem key={method} value={method}>
              {t(`paymentJournal.methods.${method}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {sites.length > 1 || filter.siteId ? (
        <Select value={filter.siteId ?? ALL} onValueChange={(value) => onChange({ ...filter, siteId: value === ALL ? undefined : value })}>
          <SelectTrigger className='min-h-11 w-full sm:w-52' aria-label={t('paymentJournal.filters.site')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('paymentJournal.filters.allSites')}</SelectItem>
            {sites.map((site) => (
              <SelectItem key={site.id} value={site.id}>
                {site.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {hasPaymentJournalFilter(filter) ? (
        <Button type='button' variant='ghost' className='min-h-11' data-action-exempt='ui-state' onClick={() => onChange({})}>
          {t('paymentJournal.filters.reset')}
        </Button>
      ) : null}
    </div>
  )
}
