import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const ALL = 'all'

type PlannerAdviserOption = { value: string; label: string }

/** AUT-4906: whose appointments stand out in the planner. */
export function PlannerAdviserSelect({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<PlannerAdviserOption>
  value: string | undefined
  onChange: (value: string | undefined) => void
}) {
  const { t } = useTranslation('workshop')
  // A link can name a person this member may not read: say that somebody is chosen, never show the id.
  const unknown = value !== undefined && !options.some((option) => option.value === value)
  return (
    <Select value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? undefined : next)}>
      <SelectTrigger aria-label={t('serviceAdvisor.label')} data-testid="planner-adviser-filter" className="w-full max-md:min-h-11 sm:w-52">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('serviceAdvisor.planner.all')}</SelectItem>
        {unknown ? <SelectItem value={value}>{t('serviceAdvisor.filterMark', { value: t('orders.list.filterMarks.oneMechanic') })}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

type PlannerAdviserStatusProps = {
  count: number
  /** "My orders" found nothing: the user may have no linked employee. */
  missingLink: boolean
  onReset: () => void
}

/** Says how many appointments stand out, and why none does: the others are only pale, so an empty match looks like a fault. */
export function PlannerAdviserStatus({ count, missingLink, onReset }: PlannerAdviserStatusProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm" data-testid="planner-adviser-status">
      <p role="status" className="min-w-0">
        {count > 0 ? t('serviceAdvisor.planner.matches', { count }) : t('serviceAdvisor.planner.noMatch')}
        {count === 0 && missingLink ? ` ${t('serviceAdvisor.planner.mineHint')}` : null}
      </p>
      <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" data-action-exempt="ui-state" onClick={onReset}>
        {t('serviceAdvisor.planner.reset')}
      </Button>
    </div>
  )
}
