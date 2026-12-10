import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { addLocalDays, formatDateLabel } from '@/features/workshop/planner/planner-time'
import { BOARD_TIME_ZONE } from './useBoardDay'

type BoardDayNavProps = {
  date: string
  isToday: boolean
  hrefFor: (date: string | null) => string
}

/** Previous / today / next day controls with the shown day; the day lives in `?date=`. */
export function BoardDayNav({ date, isToday, hrefFor }: BoardDayNavProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="board-day-nav">
      <Button variant="outline" size="icon" className="max-md:size-11" asChild>
        <Link to={hrefFor(addLocalDays(date, -1))} replace aria-label={t('board.day.previous')}>
          <ChevronLeft />
        </Link>
      </Button>
      {isToday ? (
        <Button variant="outline" className="max-md:min-h-11" disabled>
          {t('board.day.today')}
        </Button>
      ) : (
        <Button variant="outline" className="max-md:min-h-11" asChild>
          <Link to={hrefFor(null)} replace>
            {t('board.day.today')}
          </Link>
        </Button>
      )}
      <Button variant="outline" size="icon" className="max-md:size-11" asChild>
        <Link to={hrefFor(addLocalDays(date, 1))} replace aria-label={t('board.day.next')}>
          <ChevronRight />
        </Link>
      </Button>
      <p className="ml-2 text-sm font-medium text-foreground" data-testid="board-day-label">
        {formatDateLabel(date, BOARD_TIME_ZONE)}
      </p>
    </div>
  )
}
