import { useDroppable } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'
import { WorkshopOrderCard } from '@/components/workshop/WorkshopOrderCard'
import type { BoardAssignmentTarget, BoardOrder } from '@/api/workshop'
import { InfoHint } from '@/components/ui/info-hint'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import type { WorkshopBoardColumnModel } from './workshop-board-model'
import { WorkshopBoardLoadMeter } from '@/components/workshop/WorkshopBoardLoadMeter'
import {
  WORKSHOP_BOARD_REASSIGN_COLUMN_ID,
  WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID,
} from './workshop-board-announcements'
import type { PendingBoardMoves } from './useWorkshopBoardAssignment'
import { findForeignTaskMechanicNames } from './workshop-board-handover'
import { boardSearchMatchOf } from './workshop-board-search'
import type { BoardPresence } from './workshop-board-presence'
import { WorkshopBoardPresenceLine } from './WorkshopBoardPresenceLine'
import {
  workshopBoardColumnClassName,
  workshopBoardCountBadgeClassName,
  workshopBoardUnassignedColumnClassName,
} from './workshop-board-column-styles'

const WORKSHOP_BOARD_WAITING_COLUMN_ID = 'waiting'

function boardColumnTestId(id: string) {
  if (id === WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID) return 'unassigned'
  if (id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID) return 'reassign'
  return id
}

function columnBorderClassName(isReassign: boolean, isOver: boolean) {
  if (isReassign) return 'border-2 border-foreground/40'
  return isOver ? 'border-muted-foreground/60 bg-muted' : 'border-border'
}

/** Lane classes: pinned unassigned lane, border by drag state, dimmed while the mechanic is on leave (AUT-1868). */
function boardColumnClassName(state: { isUnassigned: boolean; isReassign: boolean; isOver: boolean; onLeave: boolean; isBlocked: boolean }) {
  // cn, not join: a later background has to replace the lane's own `bg-muted/50`.
  return cn(
    workshopBoardColumnClassName,
    state.isUnassigned && workshopBoardUnassignedColumnClassName,
    columnBorderClassName(state.isReassign, state.isOver),
    state.onLeave && 'opacity-70',
    state.isBlocked && 'border-dashed bg-foreground/10',
  )
}

function shownOrderCount(orders: BoardOrder[], matchingIds: ReadonlySet<string> | null) {
  return matchingIds ? orders.filter((order) => matchingIds.has(order.id)).length : orders.length
}

function ColumnOrderCards({
  orders,
  activeId,
  matchingIds,
  canAssign,
  quickAssignTargets,
  assignmentHintKind,
  pendingMoves,
  mechanicNameById,
  showWaitingReason,
  onQuickAssign,
  onQuickUnassign,
}: {
  orders: BoardOrder[]
  activeId: string | null
  matchingIds: ReadonlySet<string> | null
  canAssign: boolean
  quickAssignTargets: BoardAssignmentTarget[]
  assignmentHintKind?: BoardAssignmentTarget['kind'] | null
  pendingMoves: PendingBoardMoves
  mechanicNameById: ReadonlyMap<string, string>
  showWaitingReason: boolean
  onQuickAssign: (orderId: string, target: BoardAssignmentTarget) => void
  onQuickUnassign: (orderId: string, kind: BoardAssignmentTarget['kind']) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {orders.map((order) => (
        <WorkshopOrderCard
          key={order.id}
          order={order}
          isPlaceholder={order.id === activeId}
          canAssign={canAssign}
          isMoving={pendingMoves.has(order.id)}
          searchMatch={boardSearchMatchOf(matchingIds, order.id)}
          quickAssignTargets={quickAssignTargets}
          assignmentHintKind={assignmentHintKind}
          taskMechanicNames={findForeignTaskMechanicNames(order, mechanicNameById, t('orderCard.unknownMechanic'))}
          showWaitingReason={showWaitingReason}
          onQuickAssign={(target) => onQuickAssign(order.id, target)}
          onQuickUnassign={(kind) => onQuickUnassign(order.id, kind)}
        />
      ))}
    </>
  )
}

function WorkshopBoardColumnHeader({
  label,
  presence,
  count,
  isReassign,
  isUnassigned,
  isWaiting,
  isMoveTarget,
}: {
  label: string
  presence?: BoardPresence
  count: number
  isReassign: boolean
  isUnassigned: boolean
  isWaiting: boolean
  isMoveTarget: boolean
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex items-center justify-between px-3 py-2.5 border-b border-border">
      <div className="min-w-0">
        <span className="block truncate text-sm font-semibold text-foreground">{label}</span>
        {presence && <WorkshopBoardPresenceLine presence={presence} />}
      </div>
      {isReassign && (
        <InfoHint label={t('board.reassign.hintAria')} side="bottom">
          {t('board.reassign.info')}
        </InfoHint>
      )}
      {isWaiting && (
        <InfoHint label={t('board.statusWaitingHintAria')} side="bottom">
          {t('board.statusWaitingHint')}
        </InfoHint>
      )}
      {isMoveTarget && <Spinner className="size-3.5 text-muted-foreground" />}
      <span
        data-testid={isUnassigned ? 'board-unassigned-count' : 'board-lane-count'}
        className={workshopBoardCountBadgeClassName(isUnassigned && count > 0)}
      >
        {count}
      </span>
    </div>
  )
}

/** Drop target of a column: "Neu zuweisen" never takes a card, a status lane only while its step is permitted. */
function useColumnDrop(id: string, blockedText: string | undefined) {
  const isBlocked = blockedText !== undefined
  const droppable = useDroppable({ id, disabled: id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID || isBlocked })
  return { ...droppable, isBlocked, ariaDisabled: isBlocked || undefined }
}

/** Why the dragged card cannot go to this column (status view). */
function BlockedColumnReason({ text }: { text?: string }) {
  if (!text) return null
  return (
    <p data-testid="board-column-blocked-reason" className="px-3 pt-2 text-xs font-medium text-foreground">
      {text}
    </p>
  )
}

/** Body of a column without shown cards: a drop slot while a card is dragged over it, else the empty hint. */
function EmptyColumnBody({ isDropTarget }: { isDropTarget: boolean }) {
  const { t } = useTranslation('workshop')
  if (isDropTarget) {
    return (
      <div
        data-testid="board-drop-slot"
        aria-hidden="true"
        className="h-20 rounded-md border-2 border-dashed border-muted-foreground/40"
      />
    )
  }
  return <p className="text-xs text-muted-foreground text-center mt-4">{t('board.emptyColumn')}</p>
}

export function WorkshopBoardColumn({
  column,
  activeId,
  matchingIds,
  quickAssignTargets,
  assignmentHintKind,
  pendingMoves,
  mechanicNameById,
  onQuickAssign,
  onQuickUnassign,
  canAssign,
  targetHours,
  loadOrders,
  blockedText,
  headerAction,
}: {
  column: WorkshopBoardColumnModel
  activeId: string | null
  /** Ids of cards that match the board search/filters; `null` = no filter, every card is shown. */
  matchingIds: ReadonlySet<string> | null
  quickAssignTargets: BoardAssignmentTarget[]
  assignmentHintKind?: BoardAssignmentTarget['kind'] | null
  pendingMoves: PendingBoardMoves
  mechanicNameById: ReadonlyMap<string, string>
  onQuickAssign: (orderId: string, target: BoardAssignmentTarget) => void
  onQuickUnassign: (orderId: string, kind: BoardAssignmentTarget['kind']) => void
  canAssign: boolean
  /** Mechanic columns only (undefined = no meter): target hours today, null when unknown. */
  targetHours?: number | null
  /** The hours this mechanic owns, also on other mechanics' cards. */
  loadOrders: Pick<BoardOrder, 'plannedLaborHoursOnDay'>[]
  /** Set while the dragged card may not be dropped here. */
  blockedText?: string
  headerAction?: React.ReactNode
}) {
  const { id, label, presence, orders } = column
  const { isOver, setNodeRef, isBlocked, ariaDisabled } = useColumnDrop(id, blockedText)

  const isReassign = id === WORKSHOP_BOARD_REASSIGN_COLUMN_ID
  const isUnassigned = id === WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID
  const onLeave = presence?.presenceStatus === 'ON_LEAVE'
  const isMoveTarget = [...pendingMoves.values()].includes(id)
  // Non-matching cards are not rendered, so the count and the empty hint follow what is shown.
  const shownCount = shownOrderCount(orders, matchingIds)
  return (
    <div
      ref={setNodeRef}
      aria-busy={isMoveTarget || undefined}
      aria-disabled={ariaDisabled}
      data-testid={`board-column-${boardColumnTestId(id)}`}
      className={boardColumnClassName({ isUnassigned, isReassign, isOver, onLeave, isBlocked })}
    >
      <WorkshopBoardColumnHeader
        label={label}
        presence={presence}
        count={shownCount}
        isReassign={isReassign}
        isUnassigned={isUnassigned}
        isWaiting={id === WORKSHOP_BOARD_WAITING_COLUMN_ID}
        isMoveTarget={isMoveTarget}
      />
      {headerAction}
      <BlockedColumnReason text={blockedText} />
      <WorkshopBoardLoadMeter columnId={boardColumnTestId(id)} orders={loadOrders} targetHours={targetHours} />

      <div className="flex flex-col gap-2 p-2 min-h-24">
        <ColumnOrderCards
          orders={orders}
          activeId={activeId}
          matchingIds={matchingIds}
          canAssign={canAssign}
          quickAssignTargets={quickAssignTargets}
          assignmentHintKind={assignmentHintKind}
          pendingMoves={pendingMoves}
          mechanicNameById={mechanicNameById}
          showWaitingReason={id === WORKSHOP_BOARD_WAITING_COLUMN_ID}
          onQuickAssign={onQuickAssign}
          onQuickUnassign={onQuickUnassign}
        />
        {shownCount === 0 && <EmptyColumnBody isDropTarget={isOver} />}
      </div>
    </div>
  )
}
