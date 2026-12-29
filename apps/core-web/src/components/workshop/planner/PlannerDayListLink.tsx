import { Printer } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { plannerDayListHref } from '@/features/workshop/planner/planner-day-list-actions'
import type { PlannerViewMode } from './PlannerViewToggle'

/** "Tagesliste drucken" in the planner header: day view only, a week has no single day to print. */
export function PlannerDayListLink({ viewMode, date }: { viewMode: PlannerViewMode; date: string }) {
  const { t } = useTranslation('workshop')
  if (viewMode !== 'day') return null
  return (
    <Button variant="outline" className="gap-2 max-md:min-h-11" asChild>
      <Link to={plannerDayListHref(date)}>
        <Printer className="size-4" aria-hidden />
        {t('planner.dayList.open')}
      </Link>
    </Button>
  )
}
