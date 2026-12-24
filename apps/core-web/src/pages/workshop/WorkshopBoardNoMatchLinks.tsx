import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import type { useBoardDay } from './useBoardDay'
import type { useWorkshopBoardUrlState } from './useWorkshopBoardUrlState'
import { useBoardLaterDayHit } from './useBoardLaterDayHit'
import { normalizeBoardSearchText } from './workshop-board-search'

type WorkshopBoardNoMatchLinksProps = {
  urlState: Pick<ReturnType<typeof useWorkshopBoardUrlState>, 'query' | 'partsWaiting' | 'overdue'>
  boardDay: Pick<ReturnType<typeof useBoardDay>, 'date' | 'hrefFor'>
}

/** Ways out of "no matches": the day the car is planned on, and the search over all orders. */
export function WorkshopBoardNoMatchLinks({ urlState, boardDay }: WorkshopBoardNoMatchLinksProps) {
  const { query, partsWaiting, overdue } = urlState
  const { t } = useTranslation('workshop')
  const canSearchOrders = can(useAccess(), 'workshop.order.read') && normalizeBoardSearchText(query) !== ''
  // Under a toggle filter another day would not help: it hides the order there too.
  const laterDay = useBoardLaterDayHit(query, boardDay.date, canSearchOrders && !partsWaiting && !overdue)
  if (!canSearchOrders) return null
  return (
    <div className="flex flex-wrap gap-2">
      {laterDay && (
        <Button variant="outline" size="sm" className="max-md:min-h-11" asChild>
          <Link to={boardDay.hrefFor(laterDay)}>
            {t('board.search.plannedOn', { date: `${laterDay.slice(8, 10)}.${laterDay.slice(5, 7)}.` })}
          </Link>
        </Button>
      )}
      <Button variant="outline" size="sm" className="max-md:min-h-11" asChild>
        {/* Without filter_status the order list shows open orders only. */}
        <Link to={`/workshop/orders?${new URLSearchParams({ search: query.trim(), filter_status: 'all' }).toString()}`}>
          {t('board.search.searchAll')}
        </Link>
      </Button>
    </div>
  )
}
