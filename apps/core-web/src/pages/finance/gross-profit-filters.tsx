import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useAuthSession } from '@/api/auth-session'
import type { GrossProfitFilter, GrossProfitReport, GrossProfitRowKey } from '@/api/gross-profit'
import { useMySites } from '@/api/sites'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatMonthYear } from '@/lib/format'
import { parseMonthParam } from '@/pages/hr/leave-month-url-state'

export const ALL_SITES = 'ALL'
/** Months offered in the month list, newest first. */
const MONTHS = 36
const ROWS: readonly GrossProfitRowKey[] = ['labour', 'parts_workshop', 'parts_counter', 'external', 'cars', 'other']

/** Month, range, site and opened row live in the URL; an absent value is the server's default. */
export function useGrossProfitFilter() {
  const [searchParams, setSearchParams] = useSearchParams()
  const range = searchParams.get('range')
  const filter: GrossProfitFilter = {
    month: parseMonthParam(searchParams.get('month')) ?? '',
    range: range === 'month' || range === 'ytd' ? range : '',
    siteId: searchParams.get('siteId') ?? '',
  }
  const row: GrossProfitRowKey | '' = ROWS.find((key) => key === searchParams.get('row')) ?? ''
  const setParam = (key: keyof GrossProfitFilter | 'row', value: string) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  return { filter, row, setParam }
}

function monthOptions(today: Date, selected: string) {
  const options = Array.from({ length: MONTHS }, (_, index) =>
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - index, 1, 12)).toISOString().slice(0, 7),
  )
  return !selected || options.includes(selected) ? options : [selected, ...options]
}

function Filter({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<{ value: string; label: string }>
}) {
  return (
    <div className='grid gap-1 text-sm'>
      <label htmlFor={id}>{label}</label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className='min-h-11 w-44'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function GrossProfitFilters({
  filter,
  report,
  onChange,
}: {
  filter: GrossProfitFilter
  /** The answered month, shown while the URL names none. */
  report: GrossProfitReport | undefined
  onChange: (key: keyof GrossProfitFilter, value: string) => void
}) {
  const { t } = useTranslation('finance')
  const activeSiteId = useAuthSession().data?.activeSiteId ?? ''
  const sites = useMySites().data ?? []
  const month = filter.month || report?.month || ''
  return (
    <div className='flex flex-wrap items-end gap-3'>
      <Filter
        id='gross-profit-month'
        label={t('grossProfit.month')}
        value={month}
        onChange={(value) => onChange('month', value)}
        options={monthOptions(new Date(), month).map((value) => ({
          value,
          label: formatMonthYear(new Date(`${value}-15T12:00:00Z`), 'UTC'),
        }))}
      />
      <Filter
        id='gross-profit-range'
        label={t('grossProfit.range')}
        value={filter.range || 'month'}
        onChange={(value) => onChange('range', value)}
        options={[
          { value: 'month', label: t('grossProfit.rangeMonth') },
          { value: 'ytd', label: t('grossProfit.rangeYtd') },
        ]}
      />
      {sites.length < 2 ? null : (
        <Filter
          id='gross-profit-site'
          label={t('grossProfit.site')}
          value={filter.siteId || activeSiteId}
          onChange={(value) => onChange('siteId', value)}
          options={[
            { value: ALL_SITES, label: t('grossProfit.allSites') },
            ...sites.map((site) => ({ value: site.id, label: site.name })),
          ]}
        />
      )}
    </div>
  )
}
