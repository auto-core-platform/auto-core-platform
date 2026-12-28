import { useContext, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, MoreHorizontal } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { BoardOrder } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { canReportDelay } from '@/features/actions/work-order-contact-actions'
import { CustomerContactContext } from './customer-contact-context'

const keepFromDrag = (event: SyntheticEvent) => event.stopPropagation()
const dragGuards = {
  onMouseDown: keepFromDrag,
  onPointerDown: keepFromDrag,
  onTouchStart: keepFromDrag,
  onKeyDown: keepFromDrag,
}

/** "⋯" on an unfinished card: report a delay (AUT-3756). */
export function WorkshopOrderCardMenu({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const openContact = useContext(CustomerContactContext)
  if (!openContact || !canUpdateWorkshopOrder(access) || !canReportDelay({ orderStatus: order.status })) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t('customerContact.cardMenu', { orderNumber: order.orderNumber })}
          className="min-h-11 min-w-11 px-2"
          {...dragGuards}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" {...dragGuards}>
        <DropdownMenuItem
          data-action-id={ENTITY_ACTION_IDS.workOrderReportDelay}
          className="max-md:min-h-11"
          onSelect={() =>
            openContact({
              orderId: order.id,
              orderNumber: order.orderNumber,
              mode: 'delay',
              pickupPromisedAt: order.pickupPromisedAt,
            })
          }
        >
          <CalendarClock className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('customerContact.reportDelay')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
