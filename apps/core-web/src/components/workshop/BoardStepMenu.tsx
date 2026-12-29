import type { SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { BoardOrder } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useBoardStep } from '@/pages/workshop/board-step-context'
import { boardStepBlockOf } from '@/pages/workshop/workshop-board-next-step'

// The card starts a drag from any element inside it, so the trigger and its menu keep their events.
const stop = (event: SyntheticEvent) => event.stopPropagation()
const NO_DRAG = { onMouseDown: stop, onPointerDown: stop, onTouchStart: stop }

/** The next status step of a board card (AUT-3757); renders nothing when there is none to run. */
export function BoardStepMenu({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  const { offered, run } = useBoardStep()
  const step = offered(order)
  if (!step) return null
  const block = boardStepBlockOf(step)
  const accept = step.kind === 'ACCEPT'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 min-w-11 px-3"
          aria-label={t('board.step.menuAria', { orderNumber: order.orderNumber })}
          data-testid={`order-card-step-${order.id}`}
          {...NO_DRAG}
        >
          {t('board.step.menu')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" {...NO_DRAG}>
        <DropdownMenuItem
          className="min-h-11 flex-col items-start justify-center gap-0.5"
          disabled={block !== null}
          data-action-id={accept ? ENTITY_ACTION_IDS.workOrderAccept : ENTITY_ACTION_IDS.workOrderTaskState}
          data-testid={`board-step-${step.kind.toLowerCase()}`}
          onSelect={() => run(order)}
        >
          <span>{accept ? t('orders.list.actions.accept') : t('board.step.finish')}</span>
          {block ? (
            <span className="text-xs text-muted-foreground" data-testid="board-step-reason">
              {t(`board.step.blocked.${block}`, { count: step.openTaskCount })}
            </span>
          ) : null}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
