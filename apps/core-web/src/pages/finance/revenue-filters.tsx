import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useAuthSession } from '@/api/auth-session'
import type { RevenueStatement, RevenueStatementFilter } from '@/api/revenue-statement'
import { useMySites } from '@/api/sites'
import { DateField } from '@/components/ui/date-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** Period and site live in the URL; an absent value is the server's default (today, active site). */
export function useRevenueFilter() {
  const [searchParams, setSearchParams] = useSearchParams()
  const filter: RevenueStatementFilter = {
    from: searchParams.get('from') ?? '',
    to: searchParams.get('to') ?? '',
    siteId: searchParams.get('siteId') ?? '',
  }
  const setFilter = (key: keyof RevenueStatementFilter, value: string) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  const isReversed = filter.from !== '' && filter.to !== '' && filter.from > filter.to
  return { filter, setFilter, isReversed }
}

function SiteFilter({ siteId, onChange }: { siteId: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('finance')
  const activeSiteId = useAuthSession().data?.activeSiteId ?? ''
  const sites = useMySites().data ?? []
  if (sites.length < 2) return null
  return (
    <div className='grid gap-1 text-sm'>
      <label htmlFor='revenue-site'>{t('revenue.site')}</label>
      <Select value={siteId || activeSiteId} onValueChange={onChange}>
        <SelectTrigger id='revenue-site' className='min-h-11 w-52'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sites.map((site) => (
            <SelectItem key={site.id} value={site.id}>
              {site.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function RevenueFilters({
  filter,
  period,
  onChange,
}: {
  filter: RevenueStatementFilter
  /** The period the server answered for; shown while the URL names none. */
  period: RevenueStatement['period'] | undefined
  onChange: (key: keyof RevenueStatementFilter, value: string) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className='flex flex-wrap items-end gap-3'>
      {(['from', 'to'] as const).map((key) => (
        <div key={key} className='grid gap-1 text-sm'>
          <label htmlFor={`revenue-${key}`}>{t(`revenue.${key}`)}</label>
          <DateField
            id={`revenue-${key}`}
            aria-label={t(`revenue.${key}`)}
            value={filter[key] || (period?.[key] ?? '')}
            onChange={(value) => onChange(key, value)}
            className='h-11'
          />
        </div>
      ))}
      <SiteFilter siteId={filter.siteId} onChange={(value) => onChange('siteId', value)} />
    </div>
  )
}
