import { useTranslation } from 'react-i18next'
import { Calendar, CalendarDays } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export type PlannerViewMode = 'day' | 'week'

interface PlannerViewToggleProps {
  value: PlannerViewMode
  onChange: (mode: PlannerViewMode) => void
}

export function PlannerViewToggle({ value, onChange }: PlannerViewToggleProps) {
  const { t } = useTranslation('workshop')
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(val) => {
        if (val === 'day' || val === 'week') onChange(val)
      }}
      className="rounded-md border border-border bg-card p-0.5"
    >
      <ToggleGroupItem
        value="day"
        className="max-sm:min-h-11 rounded-sm px-3 py-1.5 text-sm gap-1.5 data-[state=on]:bg-foreground data-[state=on]:text-background"
      >
        <Calendar className="h-3.5 w-3.5" />
        {t('planner.viewMode.day')}
      </ToggleGroupItem>
      <ToggleGroupItem
        value="week"
        className="max-sm:min-h-11 rounded-sm px-3 py-1.5 text-sm gap-1.5 data-[state=on]:bg-foreground data-[state=on]:text-background"
      >
        <CalendarDays className="h-3.5 w-3.5" />
        {t('planner.viewMode.week')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
