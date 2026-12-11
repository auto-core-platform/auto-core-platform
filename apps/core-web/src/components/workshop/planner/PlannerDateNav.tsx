import * as React from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { plannerNavKeyAction } from '@/features/workshop/planner/planner-nav-keys'
import type { PlannerViewMode } from './PlannerViewToggle'

type PlannerDateNavProps = {
  anchorDate: string
  viewMode: PlannerViewMode
  timezone: string
  shiftAnchor: (days: number) => void
  setAnchorDate: (date: string) => void
}

/** Prev / next, "Heute" and a date picker for the planner header; T = today, arrows page. */
export function PlannerDateNav({ anchorDate, viewMode, timezone, shiftAnchor, setAnchorDate }: PlannerDateNavProps) {
  const { t } = useTranslation('workshop')
  const step = viewMode === 'day' ? 1 : 7
  const today = formatLocalDate(new Date(), timezone)

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const action = plannerNavKeyAction(event, step)
      if (!action) return
      event.preventDefault()
      if (action === 'today') setAnchorDate(formatLocalDate(new Date(), timezone))
      else shiftAnchor(action)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [step, timezone, setAnchorDate, shiftAnchor])

  return (
    <>
      <Button
        variant="outline"
        size="icon"
        className="max-md:size-11"
        onClick={() => shiftAnchor(-step)}
        aria-label={t('planner.page.previous')}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <div className="w-44">
        <DateField
          value={anchorDate}
          onChange={(iso) => iso && setAnchorDate(iso)}
          aria-label={t('planner.page.jumpToDate')}
          data-testid="planner-date-jump"
        />
      </div>
      <Button
        variant="outline"
        size="icon"
        className="max-md:size-11"
        onClick={() => shiftAnchor(step)}
        aria-label={t('planner.page.next')}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
      <Button
        variant="outline"
        className="max-md:min-h-11"
        disabled={anchorDate === today}
        onClick={() => setAnchorDate(today)}
      >
        {t('planner.page.today')}
      </Button>
    </>
  )
}
