import { useTranslation } from 'react-i18next'
import type { OpenNoticeAction, OpenNoticeState } from '@/api/vehicle-notices'
import { Badge } from '@/components/ui/badge'
import { formatIsoDateOnly } from '@/lib/format'
import { cn } from '@/lib/utils'
import { formatVehicleNoticeType } from './vehicle-notice-model'

const COUNT_KEYS = ['total', 'open', 'planned', 'done', 'dismissed'] as const
const STATE_KEYS = ['active', 'OPEN', 'PLANNED', 'DONE', 'DISMISSED'] as const

export type OpenCampaignStateFilter = OpenNoticeState | undefined

export function stateFromSelectValue(value: string): OpenCampaignStateFilter {
  return value === 'active' ? undefined : (value as OpenNoticeState)
}

export function StateSelect({
  value,
  onChange,
}: {
  value: OpenCampaignStateFilter
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('vehicles')
  return (
    <div className='space-y-1'>
      <label htmlFor='open-campaigns-state' className='text-sm font-medium leading-none'>
        {t('openCampaigns.filters.state')}
      </label>
      <select data-list-filter
        id='open-campaigns-state'
        value={value ?? 'active'}
        onChange={(event) => onChange(event.target.value)}
        className='flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm'
      >
        {STATE_KEYS.map((key) => (
          <option key={key} value={key}>
            {t(`openCampaigns.states.${key}`)}
          </option>
        ))}
      </select>
    </div>
  )
}

function ActionCard({
  action,
  selected,
  onSelect,
}: {
  action: OpenNoticeAction
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation('vehicles')
  const name = action.external_ref ?? action.title
  const percent = action.total > 0 ? Math.round((action.done / action.total) * 100) : 0
  const selectable = action.external_ref !== null
  const className = cn(
    'flex h-full w-full flex-col gap-2 rounded-md border p-3 text-left text-sm',
    selectable && 'transition-colors hover:bg-accent',
    selected && 'border-primary bg-accent',
  )
  const Wrapper = selectable ? 'button' : 'div'
  return (
    <li>
      <Wrapper
        {...(selectable
          ? { type: 'button' as const, 'aria-pressed': selected, 'aria-label': t('openCampaigns.selectAction', { name }), onClick: onSelect }
          : {})}
        data-testid='open-campaigns-action'
        className={className}
      >
        <span className='flex flex-wrap items-center gap-2'>
          <Badge variant='outline'>{formatVehicleNoticeType(action.type)}</Badge>
          <span className='font-mono text-xs'>{action.external_ref ?? t('openCampaigns.noRef')}</span>
        </span>
        <span className='break-words font-medium'>{action.title}</span>
        {action.due_date ? (
          <span className='text-muted-foreground'>
            {t('openCampaigns.summaryDue', { date: formatIsoDateOnly(action.due_date) })}
          </span>
        ) : null}
        <span className='flex flex-wrap gap-x-3 gap-y-1'>
          {COUNT_KEYS.map((key) => (
            <span key={key}>
              <span className='text-muted-foreground'>{t(`openCampaigns.counts.${key}`)} </span>
              <span className='font-medium'>{action[key]}</span>
            </span>
          ))}
        </span>
        <span
          role='progressbar'
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={t('openCampaigns.progress', { done: action.done, total: action.total })}
          className='block h-2 w-full overflow-hidden rounded-full bg-primary/20'
        >
          <span className='block h-full bg-primary' style={{ width: `${percent}%` }} />
        </span>
      </Wrapper>
    </li>
  )
}

/** One card per campaign or recall with its counters; selecting a card filters the case list. */
export function OpenCampaignsSummary({
  actions,
  actionsTotal,
  selectedRef,
  onSelect,
}: {
  actions: OpenNoticeAction[]
  actionsTotal: number
  selectedRef: string | undefined
  onSelect: (ref: string | undefined) => void
}) {
  const { t } = useTranslation('vehicles')
  if (actions.length === 0) return null
  return (
    <section className='space-y-2' aria-labelledby='open-campaigns-summary-title'>
      <h2 id='open-campaigns-summary-title' className='text-base font-semibold'>
        {t('openCampaigns.summaryTitle')}
      </h2>
      <ul className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3' data-testid='open-campaigns-summary'>
        {actions.map((action) => (
          <ActionCard
            key={`${action.external_ref}|${action.type}|${action.title}`}
            action={action}
            selected={action.external_ref !== null && action.external_ref === selectedRef}
            onSelect={() =>
              onSelect(action.external_ref === null || action.external_ref === selectedRef ? undefined : action.external_ref)
            }
          />
        ))}
      </ul>
      {actionsTotal > actions.length ? (
        <p className='text-sm text-muted-foreground'>
          {t('openCampaigns.moreActions', { shown: actions.length, total: actionsTotal })}
        </p>
      ) : null}
    </section>
  )
}
