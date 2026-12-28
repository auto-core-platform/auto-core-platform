import { useContext, type SyntheticEvent } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import {
  canAcceptWorkshopOrder,
  canManageWorkshopTasks,
  canUpdateWorkshopOrder,
} from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { BoardNoShowContext } from '@/pages/workshop/board-no-show-context'

// The card is draggable as a whole: the menu keeps its own pointer events.
const stop = (event: SyntheticEvent) => event.stopPropagation()

/** "…" menu of a card whose customer did not come: new appointment, arrived after all, cancel (AUT-3766). */
export function BoardNoShowMenu({ orderId, orderNumber }: { orderId: string; orderNumber: string }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const openAction = useContext(BoardNoShowContext)
  const mayUpdate = canUpdateWorkshopOrder(access)
  const items = [
    { action: 'move', id: ENTITY_ACTION_IDS.workOrderReschedule, label: t('noShow.newAppointment'), allowed: mayUpdate },
    { action: 'arrived', id: ENTITY_ACTION_IDS.workOrderAccept, label: t('noShow.arrived'), allowed: canAcceptWorkshopOrder(access) },
    { action: 'cancel', id: ENTITY_ACTION_IDS.workOrderCancel, label: t('noShow.cancel'), allowed: mayUpdate && canManageWorkshopTasks(access) },
  ] as const
  const allowed = items.filter((item) => item.allowed)
  if (!openAction || allowed.length === 0) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto min-h-11 min-w-11"
          aria-label={t('noShow.menuAria', { orderNumber })}
          data-testid={`order-no-show-menu-${orderId}`}
          onMouseDown={stop}
          onPointerDown={stop}
          onTouchStart={stop}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onMouseDown={stop} onPointerDown={stop} onTouchStart={stop}>
        {allowed.map((item) => (
          <DropdownMenuItem
            key={item.action}
            className="min-h-11"
            data-action-id={item.id}
            data-testid={`order-no-show-${item.action}`}
            onSelect={() => openAction(orderId, item.action)}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
