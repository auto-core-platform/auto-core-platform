import { useTranslation } from 'react-i18next'
import type { ActivityActionOption } from '../activity-action-filter'

/** Action filter by the titles the table shows, so nobody has to know the logged codes. */
export function ActivityActionSelect({
  value,
  options,
  onChange,
}: {
  value: string
  options: ActivityActionOption[]
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('agent')
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-1.5">
      <label htmlFor="activity-action-select" className="text-xs text-muted-foreground font-medium">
        {t('activity.filters.actionLabel')}:
      </label>
      <select
        data-list-filter
        id="activity-action-select"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full rounded-md border border-border bg-card px-2.5 py-1 text-base text-foreground shadow-sm focus:border-ring focus:outline-none sm:w-56 md:text-xs"
        data-testid="filter-action-select"
      >
        <option value="ALL">{t('activity.filters.allActions')}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}
