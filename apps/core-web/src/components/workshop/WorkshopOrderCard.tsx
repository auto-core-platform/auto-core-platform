import { useDraggable } from '@dnd-kit/core'
import { Link } from 'react-router-dom'
import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useTranslation } from 'react-i18next'
import { GripVertical } from 'lucide-react'
import { type PointerEvent, type SyntheticEvent } from 'react'
import { Badge } from '@/components/ui/badge'
import { StatusBadge, formatStatusLabel } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { formatNumber } from '@/lib/format/display'
import {
  type BoardScheduleDelay,
  formatBoardScheduleWindow,
  getBoardScheduleDelay,
  isFinishedBoardOrder,
  splitOverdueDuration,
} from '@/pages/workshop/workshop-board-schedule'
import { BoardDoneSince } from './BoardDoneSince'
import { BoardNoShowMenu } from './BoardNoShowMenu'
import { WorkshopOrderCardMenu } from './WorkshopOrderCardMenu'
import { useNowMinute } from '@/pages/workshop/useNowMinute'
import { PickupPromise } from './PickupPromise'
import { BoardStepMenu } from './BoardStepMenu'
import { useBoardStep } from '@/pages/workshop/board-step-context'
import { WorkshopOrderProgress } from './WorkshopOrderProgress'
import { BadgesWithConcern, WarrantyMark } from './WorkshopOrderSummary'
import { formatCustomerName } from '@/lib/format-customer-name'
import { EstimateStateBadge } from './EstimateStateBadge'
import { OrderPriorityBadge } from './OrderPriorityBadge'
import { PartsBorderText, PartsStatusBadge } from './PartsStatusBadge'
import { WaitingReasonLine } from './WaitingReasonLine'
import type {
  BoardAssignmentTarget,
  BoardOrder,
  PartsStatus,
} from '@/api/workshop'

interface WorkshopOrderCardContentProps {
  order: BoardOrder
  isDragging?: boolean
  /** View-only: no drag affordance. */
  readOnly?: boolean
  /** The card being dragged keeps its slot in the source column (invisible) so the column height stays stable. */
  isPlaceholder?: boolean
  /** A server-confirmed move is in flight: the card stays put, cannot be moved again and shows pending. */
  isMoving?: boolean
  quickAssignTargets?: BoardAssignmentTarget[]
  /** Which other assignment the card shows as a small hint (bay in the mechanic view, mechanic in the bay view). */
  assignmentHintKind?: BoardAssignmentTarget['kind'] | null
  /** Mechanics that own tasks of this order other than the order's own mechanic. */
  taskMechanicNames?: string[]
  /** Waiting lane only: the card names why it waits. */
  showWaitingReason?: boolean
  onQuickAssign?: (target: BoardAssignmentTarget) => void
  onQuickUnassign?: (kind: BoardAssignmentTarget['kind']) => void
  setNodeRef?: (element: HTMLElement | null) => void
  setActivatorNodeRef?: (element: HTMLElement | null) => void
  dragAttributes?: ReturnType<typeof useDraggable>['attributes']
  dragListeners?: ReturnType<typeof useDraggable>['listeners']
}

const partsStatusBorder: Record<PartsStatus, string> = {
  READY: 'border-l-success',
  SHORTAGE: 'border-l-destructive',
  WAITING: 'border-l-warning',
  NO_PARTS: 'border-l-border',
}

/** AUT-3741: a preparation of an own car has no customer; the line says what it is. */
function getCustomerName(order: BoardOrder, dealerStockLabel: string, stockPrepLabel: string): string {
  if (order.customer) return formatCustomerName(order.customer)
  return order.purpose === 'STOCK_PREP' ? stockPrepLabel : dealerStockLabel
}

// The mouse and touch sensors start a drag from any element inside the card, so the Assign
// trigger and its menu stop those events before they reach the draggable root.
function stopEventFromStartingDrag(event: SyntheticEvent) {
  event.stopPropagation()
}

const DRAG_DISTANCE_PX = 5

/**
 * dnd-kit swallows the click that ends a drag but cannot cancel the anchor's default navigation.
 * A one-shot capture listener, registered before dnd-kit's own, cancels the click when the pointer
 * moved past the drag threshold between press and release.
 */
function cancelLinkClickAfterDrag(event: PointerEvent<HTMLElement>) {
  const startX = event.clientX
  const startY = event.clientY
  const onClick = (click: MouseEvent) => {
    if (Math.hypot(click.clientX - startX, click.clientY - startY) >= DRAG_DISTANCE_PX) {
      click.preventDefault()
    }
  }
  document.addEventListener('click', onClick, { capture: true, once: true })
  window.addEventListener(
    'pointerup',
    () => window.setTimeout(() => document.removeEventListener('click', onClick, true), 0),
    { once: true },
  )
}

/** Keyboard drag handle. It is a sibling of the Assign control, so no button sits inside another. */
function DragGrip({
  orderNumber,
  activatorRef,
  attributes,
  hidden = false,
}: {
  hidden?: boolean
  orderNumber: string
  activatorRef?: (element: HTMLElement | null) => void
  attributes?: ReturnType<typeof useDraggable>['attributes']
}) {
  const { t } = useTranslation('workshop')
  if (hidden) return null
  if (!attributes) {
    return (
      <div className="absolute top-2 right-2 text-muted-foreground/60 pointer-events-none" aria-hidden="true">
        <GripVertical className="h-4 w-4" />
      </div>
    )
  }
  return (
    <button
      ref={activatorRef}
      type="button"
      data-dnd-grip-handle="true"
      aria-label={t('orderCard.move', { orderNumber })}
      className="absolute top-1 right-1 flex h-11 w-11 min-h-[24px] min-w-[24px] items-center justify-center rounded-sm text-muted-foreground cursor-grab touch-none hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      {...attributes}
    >
      <GripVertical className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

function TaskMechanicsLine({ orderId, names = [] }: { orderId: string; names?: string[] }) {
  const { t } = useTranslation('workshop')
  if (names.length === 0) return null
  return (
    <p data-testid={`order-card-task-mechanics-${orderId}`} className="text-xs text-muted-foreground break-words mt-1">
      {t('orderCard.taskMechanics', { names: names.join(', ') })}
    </p>
  )
}

function OrderCustomerVehicle({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <p className="text-sm font-semibold text-foreground pr-12 leading-snug break-words">
        {getCustomerName(order, t('orderCard.dealerStock'), t('orderCard.stockPrepMark'))}
      </p>
      <p className="text-xs text-muted-foreground break-words mt-0.5">
        {joinLabelParts([formatVehicleLabel(order.vehicle), order.vehicle.plate])}
      </p>
    </>
  )
}

function OrderAssignmentNotes({
  order,
  targets,
  hintKind,
  taskMechanicNames,
}: {
  order: BoardOrder
  targets?: BoardAssignmentTarget[]
  hintKind?: BoardAssignmentTarget['kind'] | null
  taskMechanicNames?: string[]
}) {
  return (
    <>
      <OtherAssignmentHint order={order} targets={targets} kind={hintKind} />
      <TaskMechanicsLine orderId={order.id} names={taskMechanicNames} />
    </>
  )
}

function useDelayLabel(delay: BoardScheduleDelay | null): string | null {
  const { t } = useTranslation('workshop')
  if (!delay) return null
  if (delay.kind === 'startMissed') return t('orderCard.scheduleStartMissed')
  if (delay.kind === 'noShow') return t('orderCard.noShow')
  const { unit, count } = splitOverdueDuration(delay.minutes)
  if (unit === 'days') return t('orderCard.scheduleOverdueDays', { count })
  if (unit === 'hours') return t('orderCard.scheduleOverdueHours', { count })
  return t('orderCard.scheduleOverdueMinutes', { count })
}

const DELAY_STATUS = { overdue: 'OVERDUE', startMissed: 'START_MISSED', noShow: 'NO_SHOW' } as const

/** The delay mark of a card; a no-show carries its menu with it. */
function ScheduleDelayBadge({ delay, order }: { delay: BoardScheduleDelay; order: BoardOrder }) {
  const label = useDelayLabel(delay)
  return (
    <>
      <span data-testid="order-schedule-delay">
        <StatusBadge status={DELAY_STATUS[delay.kind]} label={label ?? undefined} />
      </span>
      {delay.kind === 'noShow' ? <BoardNoShowMenu orderId={order.id} orderNumber={order.orderNumber} /> : null}
    </>
  )
}

function OrderSchedule({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  const nowMs = useNowMinute()
  const windowLabel = formatBoardScheduleWindow(order, nowMs)
  const delay = getBoardScheduleDelay(order, nowMs)
  // The board has no completion stamp; the last order update is the closest one, as in the pickup section.
  const doneAt = isFinishedBoardOrder(order.status) ? order.updatedAt : null
  if (!windowLabel && !delay && !doneAt) return null

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {windowLabel ? (
        <span
          data-testid="order-schedule-window"
          aria-label={t('orderCard.scheduleWindowAria', { window: windowLabel })}
          className="text-xs font-medium text-foreground tabular-nums"
        >
          {windowLabel}
        </span>
      ) : null}
      {delay ? <ScheduleDelayBadge delay={delay} order={order} /> : null}
      {doneAt ? <BoardDoneSince completedAt={doneAt} nowMs={nowMs} className="text-xs text-foreground" /> : null}
    </div>
  )
}

function OrderLaborHours({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  if (!order.plannedLaborHours) return null
  return (
    <p data-testid={`order-card-labor-hours-${order.id}`} className="text-xs font-medium text-foreground tabular-nums mt-1">
      {t('orderCard.laborHours', { hours: formatNumber(order.plannedLaborHours, { maximumFractionDigits: 1 }) })}
    </p>
  )
}

type CurrentAssignmentIds = { mechanicId?: string | null; bayId?: string | null }

function isCurrentAssignment(target: BoardAssignmentTarget, current: CurrentAssignmentIds): boolean {
  return target.id === (target.kind === 'mechanic' ? current.mechanicId : current.bayId)
}

/** Small hint with the assignment that is not the board's column axis. */
function OtherAssignmentHint({
  order,
  targets = [],
  kind,
}: {
  order: BoardOrder
  targets?: BoardAssignmentTarget[]
  kind: BoardAssignmentTarget['kind'] | null | undefined
}) {
  const { t } = useTranslation('workshop')
  if (!kind) return null
  const targetId = kind === 'mechanic' ? order.mechanicId : order.bayId
  const name = targets.find((target) => target.kind === kind && target.id === targetId)?.label
  if (!name) return null
  return (
    <p data-testid={`order-card-other-assignment-${order.id}`} className="text-xs text-muted-foreground break-words mt-1">
      {kind === 'mechanic' ? t('orderCard.otherMechanic', { name }) : t('orderCard.otherBay', { name })}
    </p>
  )
}

function AssignTargetText({ target }: { target: BoardAssignmentTarget }) {
  return (
    <span className="flex flex-col">
      {target.label}
      {target.detail && <span className="text-xs text-muted-foreground">{target.detail}</span>}
    </span>
  )
}

function QuickAssignMenu({
  orderNumber,
  targets,
  isMoving,
  currentIds,
  onQuickAssign,
  onQuickUnassign,
}: {
  orderNumber: string
  targets: BoardAssignmentTarget[]
  isMoving: boolean
  currentIds: CurrentAssignmentIds
  onQuickAssign?: (target: BoardAssignmentTarget) => void
  onQuickUnassign?: (kind: BoardAssignmentTarget['kind']) => void
}) {
  const { t } = useTranslation('workshop')
  if (targets.length === 0) return null
  const clearKinds = [
    ...(currentIds.mechanicId ? (['mechanic'] as const) : []),
    ...(currentIds.bayId ? (['bay'] as const) : []),
  ]
  return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t('orderCard.assignAria', { orderNumber: orderNumber })}
            className="min-h-11 min-w-11 px-3"
            disabled={isMoving}
            onMouseDown={stopEventFromStartingDrag}
            onPointerDown={stopEventFromStartingDrag}
            onTouchStart={stopEventFromStartingDrag}
          >
            {isMoving && <Spinner className="size-3.5" />}
            {t('orderCard.assign')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onMouseDown={stopEventFromStartingDrag}
          onPointerDown={stopEventFromStartingDrag}
          onTouchStart={stopEventFromStartingDrag}
        >
          <DropdownMenuLabel>{t('orderCard.assignTo')}</DropdownMenuLabel>
          {(['mechanic', 'bay'] as const).map((kind) => {
            const group = targets.filter((target) => target.kind === kind)
            if (group.length === 0) return null
            return (
              <div key={kind} role="group" data-testid={`assign-group-${kind}`}>
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  {kind === 'mechanic' ? t('orderCard.groupMechanics') : t('orderCard.groupBays')}
                </DropdownMenuLabel>
                {group.map((target) => (
                  <DropdownMenuCheckboxItem
                    key={`${target.kind}-${target.id}`}
                    data-testid={`assign-${target.kind}-${target.id}`}
                    className="max-md:min-h-11"
                    checked={isCurrentAssignment(target, currentIds)}
                    onSelect={() => {
                      if (!isCurrentAssignment(target, currentIds)) onQuickAssign?.(target)
                    }}
                  >
                    <AssignTargetText target={target} />
                  </DropdownMenuCheckboxItem>
                ))}
              </div>
            )
          })}
          {clearKinds.length > 0 && <DropdownMenuSeparator />}
          {clearKinds.map((kind) => (
            <DropdownMenuItem
              key={`clear-${kind}`}
              data-testid={`unassign-${kind}`}
              className="max-md:min-h-11"
              onSelect={() => onQuickUnassign?.(kind)}
            >
              {kind === 'mechanic' ? t('orderCard.removeMechanic') : t('orderCard.removeBay')}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
  )
}

function CarWithCustomerBadge({ show }: { show: boolean }) {
  const { t } = useTranslation('workshop')
  return show ? <Badge variant="outline">{t('carAway.markShort')}</Badge> : null
}

function MechanicOverlapBadge({ show }: { show: boolean }) {
  const { t } = useTranslation('workshop')
  return show ? <Badge variant="outline" className="border-warning">{t('board.overlapBadge')}</Badge> : null
}

function OrderBadgesRow({
  order,
  targets = [],
  readOnly,
  isMoving,
  onQuickAssign,
  onQuickUnassign,
}: {
  order: BoardOrder
  targets?: BoardAssignmentTarget[]
  readOnly: boolean
  isMoving: boolean
  onQuickAssign?: (target: BoardAssignmentTarget) => void
  onQuickUnassign?: (kind: BoardAssignmentTarget['kind']) => void
}) {
  const assignTargets = readOnly ? [] : targets
  const hasStep = useBoardStep().offered(order) !== null
  return (
    <div className="flex items-center gap-1.5 mt-2 flex-wrap">
      <BadgesWithConcern order={order} besideButton={assignTargets.length > 0 || hasStep} keepWidth={hasStep}>
        <OrderPriorityBadge priority={order.priority} />
        <StatusBadge status={order.status} label={formatStatusLabel(order.status)} />
        <PartsStatusBadge order={order} />
        <EstimateStateBadge state={order.estimateState} orderId={order.id} />
        <CarWithCustomerBadge show={order.carWithCustomer === true} />
        <MechanicOverlapBadge show={order.mechanicOverlap === true} />
      </BadgesWithConcern>
      <div className="ml-auto flex gap-1.5 empty:hidden">
        <WorkshopOrderCardMenu order={order} />
        <BoardStepMenu order={order} />
        <QuickAssignMenu
          orderNumber={order.orderNumber}
          targets={assignTargets}
          isMoving={isMoving}
          currentIds={order}
          onQuickAssign={onQuickAssign}
          onQuickUnassign={onQuickUnassign}
        />
      </div>
    </div>
  )
}

export function WorkshopOrderCardContent({
  order,
  isDragging = false,
  readOnly = false,
  isPlaceholder = false,
  isMoving = false,
  quickAssignTargets,
  assignmentHintKind,
  taskMechanicNames,
  showWaitingReason,
  onQuickAssign,
  onQuickUnassign,
  setNodeRef,
  setActivatorNodeRef,
  dragAttributes,
  dragListeners,
}: WorkshopOrderCardContentProps) {
  const borderColor = partsStatusBorder[order.partsStatus]

  return (
    <div
      ref={setNodeRef}
      data-testid={`workshop-order-card-${order.id}`}
      aria-busy={isMoving || undefined}
      className={cn(
        'relative rounded-md border bg-card shadow-sm border-l-4 p-3 select-none transition-shadow',
        !readOnly && 'cursor-grab active:cursor-grabbing',
        borderColor,
        isDragging && 'shadow-lg ring-2 ring-muted-foreground/30 touch-none',
        isPlaceholder && 'invisible touch-none',
      )}
      {...dragListeners}
    >
      <PartsBorderText order={order} />
      <DragGrip
        orderNumber={order.orderNumber}
        activatorRef={setActivatorNodeRef}
        attributes={dragAttributes}
        hidden={readOnly}
      />

      {/* Order number */}
      <p className="flex flex-wrap items-center gap-x-1 pr-10 text-xs font-mono mb-1">
        <Link
          to={`/workshop/orders/${order.id}`}
          draggable={false}
          data-testid={`order-card-link-${order.id}`}
          className="inline-flex min-h-11 items-center -my-2.5 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          onPointerDown={cancelLinkClickAfterDrag}
        >
          {order.orderNumber}
        </Link>
        <WarrantyMark order={order} />
      </p>

      <OrderCustomerVehicle order={order} />

      <OrderLaborHours order={order} />

      <OrderAssignmentNotes
        order={order}
        targets={quickAssignTargets}
        hintKind={assignmentHintKind}
        taskMechanicNames={taskMechanicNames}
      />

      <OrderSchedule order={order} />

      <PickupPromise status={order.status} pickupPromisedAt={order.pickupPromisedAt} />

      <WorkshopOrderProgress order={order} />

      <WaitingReasonLine order={order} show={showWaitingReason} />

      <OrderBadgesRow
        order={order}
        targets={quickAssignTargets}
        readOnly={readOnly}
        isMoving={isMoving}
        onQuickAssign={onQuickAssign}
        onQuickUnassign={onQuickUnassign}
      />
    </div>
  )
}

interface WorkshopOrderCardProps {
  order: BoardOrder
  isPlaceholder?: boolean
  isMoving?: boolean
  /** Board search/filter result: `true` highlights the card, `false` hides it, `undefined` = no filter active. */
  searchMatch?: boolean
  quickAssignTargets?: BoardAssignmentTarget[]
  assignmentHintKind?: BoardAssignmentTarget['kind'] | null
  taskMechanicNames?: string[]
  onQuickAssign?: (target: BoardAssignmentTarget) => void
  onQuickUnassign?: (kind: BoardAssignmentTarget['kind']) => void
  showWaitingReason?: boolean
  /** False: view-only card without drag handle, drag listeners or assign menu. */
  canAssign?: boolean
}

export function WorkshopOrderCard({ canAssign = true, searchMatch, ...props }: WorkshopOrderCardProps) {
  const stepDraggable = useBoardStep().draggable(props.order)
  // Board search hides cards that do not match; dimming alone left them looking actionable.
  if (searchMatch === false) return null
  return (
    <div
      data-testid={`board-card-match-${props.order.id}`}
      data-search-match={searchMatch === undefined ? undefined : String(searchMatch)}
      className={cn('rounded-md', searchMatch === true && 'ring-2 ring-primary')}
    >
      {canAssign || stepDraggable ? (
        <DraggableWorkshopOrderCard {...props} quickAssignTargets={canAssign ? props.quickAssignTargets : []} />
      ) : (
        <WorkshopOrderCardContent
          order={props.order}
          isMoving={props.isMoving}
          quickAssignTargets={props.quickAssignTargets}
          assignmentHintKind={props.assignmentHintKind}
          taskMechanicNames={props.taskMechanicNames}
          showWaitingReason={props.showWaitingReason}
          readOnly
        />
      )}
    </div>
  )
}

function DraggableWorkshopOrderCard({
  order,
  isPlaceholder = false,
  isMoving = false,
  quickAssignTargets = [],
  assignmentHintKind = null,
  taskMechanicNames = [],
  showWaitingReason,
  onQuickAssign,
  onQuickUnassign,
}: Omit<WorkshopOrderCardProps, 'canAssign' | 'searchMatch'>) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef } = useDraggable({
    id: order.id,
    disabled: isMoving,
  })

  return (
    <WorkshopOrderCardContent
      order={order}
      isPlaceholder={isPlaceholder}
      isMoving={isMoving}
      quickAssignTargets={quickAssignTargets}
      assignmentHintKind={assignmentHintKind}
      taskMechanicNames={taskMechanicNames}
      showWaitingReason={showWaitingReason}
      onQuickAssign={onQuickAssign}
      onQuickUnassign={onQuickUnassign}
      setNodeRef={setNodeRef}
      setActivatorNodeRef={setActivatorNodeRef}
      dragAttributes={attributes}
      dragListeners={listeners}
    />
  )
}

export function WorkshopOrderCardOverlay({ order }: { order: BoardOrder }) {
  return <WorkshopOrderCardContent order={order} isDragging />
}
