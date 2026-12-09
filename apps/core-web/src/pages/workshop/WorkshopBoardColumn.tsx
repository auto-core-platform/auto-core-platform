import { useDroppable } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { WorkshopOrderCard } from '@/components/workshop/WorkshopOrderCard'
import type { BoardAssignmentTarget, BoardOrder } from '@/api/workshop'
import { InfoHint } from '@/components/ui/info-hint'
import { Spinner } from '@/components/ui/spinner'
import {
  WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
  WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID,
} from './workshop-board-announcements'
import type { PendingBoardMoves } from './useWorkshopBoardAssignment'
import { findForeignTaskMechanicNames } from './workshop-board-handover'
import { workshopBoardColumnClassName } from './workshop-board-column-styles'

function boardColumnTestId(id: string) {
  if (id === WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID) return 'unassigned'
  if (id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID) return 'reassign'
  return id
}

function WorkshopBoardColumnHeader({
  label,
  count,
  hint,
  isMoveTarget,
}: {
  label: string
  count: number
  hint: { aria: string; text: string } | null
  isMoveTarget: boolean
}) {
  return (
    <div className="flex items-center justify-between px-3 py-2.5 border-b border-border">
      <span className="text-sm font-semibold text-foreground">{label}</span>
      {hint && (
        <InfoHint label={hint.aria} side="bottom">
          {hint.text}
        </InfoHint>
      )}
      {isMoveTarget && <Spinner className="size-3.5 text-muted-foreground" />}
      <span className="text-xs font-medium rounded-full bg-border text-muted-foreground px-2 py-0.5 tabular-nums">
        {count}
      </span>
    </div>
  )
}

function columnHintFor(id: string, readOnly: boolean, t: TFunction<'workshop'>) {
  if (id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID) {
    return { aria: t('board.reassign.hintAria'), text: t('board.reassign.info') }
  }
  if (readOnly && id === 'waiting') {
    return { aria: t('board.statusWaitingHintAria'), text: t('board.statusWaitingHint') }
  }
  return null
}

export function WorkshopBoardColumn({
  id,
  label,
  orders,
  activeId,
  quickAssignTargets,
  pendingMoves,
  mechanicNameById,
  onQuickAssign,
  readOnly = false,
}: {
  id: string
  label: string
  orders: BoardOrder[]
  activeId: string | null
  quickAssignTargets: BoardAssignmentTarget[]
  pendingMoves: PendingBoardMoves
  mechanicNameById: ReadonlyMap<string, string>
  onQuickAssign: (orderId: string, target: BoardAssignmentTarget) => void
  /** Status view: the lane only shows orders, nothing can be dropped on it or dragged out of it. */
  readOnly?: boolean
}) {
  const { t } = useTranslation('workshop')
  const { isOver, setNodeRef } = useDroppable({
    id,
    disabled: readOnly || id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
  })

  const isDragging = activeId !== null
  const isReassign = id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID
  const columnHint = columnHintFor(id, readOnly, t)
  const isMoveTarget = [...pendingMoves.values()].includes(id)
  return (
    <div
      ref={setNodeRef}
      aria-busy={isMoveTarget || undefined}
      data-testid={`board-column-${boardColumnTestId(id)}`}
      className={`${workshopBoardColumnClassName} ${
        isReassign
          ? 'border-2 border-foreground/40'
          : isOver
            ? 'border-muted-foreground/60 bg-muted'
            : 'border-border'
      }`}
    >
      <WorkshopBoardColumnHeader
        label={label}
        count={orders.length}
        hint={columnHint}
        isMoveTarget={isMoveTarget}
      />

      <div className="flex flex-col gap-2 p-2 min-h-24">
        {orders.map((order) => (
          <WorkshopOrderCard
            key={order.id}
            order={order}
            isPlaceholder={order.id === activeId}
            isMoving={pendingMoves.has(order.id)}
            quickAssignTargets={readOnly ? [] : quickAssignTargets}
            isReadOnly={readOnly}
            taskMechanicNames={findForeignTaskMechanicNames(order, mechanicNameById, t('orderCard.unknownMechanic'))}
            onQuickAssign={(target) => onQuickAssign(order.id, target)}
          />
        ))}
        {orders.length === 0 && isDragging && isOver && (
          <div
            data-testid="board-drop-slot"
            aria-hidden="true"
            className="h-20 rounded-md border-2 border-dashed border-muted-foreground/40"
          />
        )}
        {orders.length === 0 && !(isDragging && isOver) && (
          <p className="text-xs text-muted-foreground text-center mt-4">{t('board.emptyColumn')}</p>
        )}
      </div>
    </div>
  )
}
