import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { addLocalDays, formatDateLabel } from '@/features/workshop/planner/planner-time'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { BOARD_TIME_ZONE } from './useBoardDay'

type BoardDayNavProps = {
  date: string
  isToday: boolean
  onChange: (date: string) => void
}

/** Previous / today / next day controls with the shown day; the day lives in `?date=`. */
export function BoardDayNav({ date, isToday, onChange }: BoardDayNavProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="board-day-nav">
      <Button
        variant="outline"
        size="icon"
        className="max-md:size-11"
        aria-label={t('board.day.previous')}
        onClick={() => onChange(addLocalDays(date, -1))}
      >
        <ChevronLeft />
      </Button>
      <Button
        variant="outline"
        className="max-md:min-h-11"
        disabled={isToday}
        onClick={() => onChange(formatLocalDateInZone(new Date(), BOARD_TIME_ZONE))}
      >
        {t('board.day.today')}
      </Button>
      <Button
        variant="outline"
        size="icon"
        className="max-md:size-11"
        aria-label={t('board.day.next')}
        onClick={() => onChange(addLocalDays(date, 1))}
      >
        <ChevronRight />
      </Button>
      <p className="ml-2 text-sm font-medium text-foreground" data-testid="board-day-label">
        {formatDateLabel(date, BOARD_TIME_ZONE)}
      </p>
    </div>
  )
}
