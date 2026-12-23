import { UserX } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import type { PlannerAwayDay } from '@/features/workshop/planner/planner-away'

type PlannerAwayBarProps = {
  days: PlannerAwayDay[]
  timezone: string
  affectedCount: number
  onlyAffected: boolean
  onToggleOnlyAffected: () => void
}

export function PlannerAwayBar({ days, timezone, affectedCount, onlyAffected, onToggleOnlyAffected }: PlannerAwayBarProps) {
  const { t } = useTranslation('workshop')
  if (days.length === 0) return null

  return (
    <section
      data-testid="planner-away-bar"
      aria-label={t('planner.grid.awayRegion')}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/50 bg-card px-3 py-2 text-sm text-destructive"
    >
      <ul className="space-y-0.5">
        {days.map((day) => {
          const labels =
            day.entries && day.entries.length > 0
              ? day.entries.map((entry) =>
                  entry.dayPart === 'MORNING' || entry.dayPart === 'AFTERNOON'
                    ? `${entry.name} (${t(`dayPart.${entry.dayPart}`)})`
                    : entry.name,
                )
              : day.names
          return (
            <li key={day.date} data-testid={`planner-away-${day.date}`} className="flex items-center gap-2">
              <UserX className="size-4 shrink-0" aria-hidden />
              <span>
                {formatDateLabel(day.date, timezone)}: {t('planner.grid.awayLabel')}: {labels.join(', ')}
              </span>
            </li>
          )
        })}
      </ul>
      {affectedCount > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="max-md:min-h-11"
          aria-pressed={onlyAffected}
          data-testid="planner-away-filter"
          onClick={onToggleOnlyAffected}
        >
          {t('planner.grid.affected', { count: affectedCount })} · {onlyAffected ? t('planner.grid.filterAll') : t('planner.grid.filterAffected')}
        </Button>
      )}
    </section>
  )
}
