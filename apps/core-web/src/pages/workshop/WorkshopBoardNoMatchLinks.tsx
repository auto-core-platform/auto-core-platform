import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { useBoardLaterDayHit } from './useBoardLaterDayHit'
import { normalizeBoardSearchText } from './workshop-board-search'

type WorkshopBoardNoMatchLinksProps = {
  query: string
  /** A toggle filter is on: another day would not help while it hides the order. */
  filtered: boolean
  boardDate: string
  hrefForDay: (date: string | null) => string
}

/** Ways out of "no matches": the day the car is planned on, and the search over all orders. */
export function WorkshopBoardNoMatchLinks({ query, filtered, boardDate, hrefForDay }: WorkshopBoardNoMatchLinksProps) {
  const { t } = useTranslation('workshop')
  const canSearchOrders = can(useAccess(), 'workshop.order.read') && normalizeBoardSearchText(query) !== ''
  const laterDay = useBoardLaterDayHit(query, boardDate, canSearchOrders && !filtered)
  if (!canSearchOrders) return null
  return (
    <div className="flex flex-wrap gap-2">
      {laterDay && (
        <Button variant="outline" size="sm" className="max-md:min-h-11" asChild>
          <Link to={hrefForDay(laterDay)}>
            {t('board.search.plannedOn', { date: `${laterDay.slice(8, 10)}.${laterDay.slice(5, 7)}.` })}
          </Link>
        </Button>
      )}
      <Button variant="outline" size="sm" className="max-md:min-h-11" asChild>
        <Link to={`/workshop/orders?${new URLSearchParams({ search: query.trim() }).toString()}`}>
          {t('board.search.searchAll')}
        </Link>
      </Button>
    </div>
  )
}
