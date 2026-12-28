import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import {
  type AssignBoardPayload,
  type BoardAssignmentTarget,
  type BoardOrder,
  useAssignBoard,
} from '@/api/workshop'
import { toastSuccessWithUndo, toastWarningWithUndo } from '@/lib/toast-actions'
import { getErrorCode, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import { bayBookedHint } from './workshop-board-bay-hint'
import { type AssignedOverlaps, mechanicOverlapHint } from './workshop-board-overlap-hint'
import { boardAbsentAssignedMessage, type BoardPresence } from './workshop-board-presence'
import { WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID } from './workshop-board-announcements'
import type { BoardHandoverRequest } from './BoardHandoverDialog'
import {
  BOARD_HANDOVER_CONFIRMATION_CODE,
  type BoardHandoverMode,
  findStartedTaskTitles,
  isScheduledBayRemoval,
  withExpectedBoardState,
} from './workshop-board-handover'

/** Order id → id of the column it is moving to. The move is server-confirmed, so these stay where they are until the server answers. */
export type PendingBoardMoves = ReadonlyMap<string, string>

/** What the hook needs to ask before a started order changes hands. Without it every move goes through directly. */
export interface BoardHandoverContext {
  orders: readonly BoardOrder[]
  mechanicNameById: ReadonlyMap<string, string>
  /** Today's presence per mechanic id (AUT-1868): assigning to an absent one shows a hint. */
  presenceByMechanicId?: ReadonlyMap<string, BoardPresence>
}

type BoardAssignmentKind = BoardAssignmentTarget['kind']

interface PendingHandover {
  orderId: string
  target: BoardAssignmentTarget | null
  payload: AssignBoardPayload
  clearKind?: BoardAssignmentKind
  request: BoardHandoverRequest
}

/** A rejected move names its reason when the server sent a domain code (order closed, mechanic inactive, ...); a 403 gets the permission copy. */
function getBoardAssignErrorMessage(t: TFunction<'workshop'>, error: unknown, orderNumber: string | undefined) {
  const fallback = t('board.assignError')
  const code = getErrorCode(error)
  // Bay conflicts name the order or request that holds the bay (from the error body), not the order being moved (AUT-2511).
  // An occupied bay also says when (AUT-3749).
  if (code?.startsWith('WORKSHOP_BAY_')) {
    return bayOccupiedMessage(error, t, DEFAULT_TIME_ZONE) ?? getErrorMessage(error, fallback)
  }
  const hasDomainCode = code !== undefined && !code.startsWith('HTTP_')
  if (getErrorStatus(error) !== 403 && !hasDomainCode) return fallback
  if (hasDomainCode && !orderNumber) return fallback
  return getErrorMessage(error, fallback, { orderNumber })
}

const NO_HANDOVER_CONTEXT: BoardHandoverContext = { orders: [], mechanicNameById: new Map() }

function buildBoardAssignPayload(
  orderId: string,
  target: BoardAssignmentTarget | null,
  viewMode: BoardViewMode,
  clearKind?: BoardAssignmentKind,
): AssignBoardPayload {
  if (clearKind === 'mechanic') return { orderId, mechanicId: null }
  if (clearKind === 'bay') return { orderId, bayId: null }
  if (target?.kind === 'mechanic') return { orderId, mechanicId: target.id }
  if (target?.kind === 'bay') return { orderId, bayId: target.id }
  return viewMode === 'mechanic' ? { orderId, mechanicId: null } : { orderId, bayId: null }
}

function getBoardAssignSuccessKey(
  target: BoardAssignmentTarget | null,
  viewMode: BoardViewMode,
  clearKind?: BoardAssignmentKind,
) {
  if (clearKind === 'mechanic') return 'orderDetail.toast.technicianUnassigned' as const
  if (clearKind === 'bay') return 'board.bayUnassigned' as const
  if (target?.kind === 'mechanic') return 'orderDetail.toast.technicianAssigned' as const
  if (target?.kind === 'bay') return 'board.bayAssigned' as const
  return viewMode === 'mechanic'
    ? ('orderDetail.toast.technicianUnassigned' as const)
    : ('board.bayUnassigned' as const)
}

/**
 * "WO-x → target" for the undoable move toast; null means a plain toast without "Rückgängig":
 * a confirmed handover already ended labor time / pinned tasks (a PATCH cannot undo that), and removing the
 * other kind than the open view has no column to name as target (null here too; the caller keeps the removal text).
 */
function getBoardMovedMessage(
  t: TFunction<'workshop'>,
  order: BoardOrder,
  target: BoardAssignmentTarget | null,
  payload: AssignBoardPayload,
  clearKind: BoardAssignmentKind | undefined,
  viewMode: BoardViewMode,
) {
  if (payload.handover) return null
  if (!target && clearKind !== undefined && clearKind !== viewMode) return null
  // A target whose name could not be resolved never shows an id or an empty arrow: plain success text instead.
  if (target && !target.label) return null
  return t('board.movedToast', { orderNumber: order.orderNumber, target: target?.label ?? t('board.unassigned') })
}

type BoardMoveAnswer = AssignedOverlaps & { bayNextBookedAt?: string | null }

/** "Rückgängig" on the absence warning, under the same limits as the move toast (AUT-3752). */
function showAbsenceWarning(
  t: TFunction<'workshop'>,
  message: string,
  overlapHint: string | undefined,
  payload: AssignBoardPayload,
  movable: BoardOrder | undefined,
  undo: (previous: BoardOrder) => void,
) {
  const warningUndo = movable && !payload.handover ? { label: t('board.undoMove'), onClick: () => undo(movable) } : undefined
  toastWarningWithUndo(message, warningUndo, overlapHint)
}

/** Toast of a confirmed move, with "Rückgängig" where the move can be taken back. */
function showBoardMovedToast({
  t,
  target,
  payload,
  clearKind,
  viewMode,
  previous,
  undoable,
  presence,
  updated,
  undo,
}: {
  t: TFunction<'workshop'>
  target: BoardAssignmentTarget | null
  payload: AssignBoardPayload
  clearKind: BoardAssignmentKind | undefined
  viewMode: BoardViewMode
  /** The order before the move. */
  previous: BoardOrder | undefined
  /** False for the move that "Rückgängig" itself makes. */
  undoable: boolean
  presence: BoardPresence | undefined
  updated: BoardMoveAnswer | undefined
  undo: (previous: BoardOrder) => void
}) {
  const overlapHint = mechanicOverlapHint(t, updated)
  const movable = undoable ? previous : undefined
  const absentMessage = boardAbsentAssignedMessage(t, target?.label ?? '', presence, previous)
  if (absentMessage) {
    showAbsenceWarning(t, absentMessage, overlapHint, payload, movable, undo)
    return
  }
  const successMessage = t(getBoardAssignSuccessKey(target, viewMode, clearKind))
  const movedMessage = movable
    ? getBoardMovedMessage(t, movable, target, payload, clearKind, viewMode) ?? (payload.handover ? null : successMessage)
    : null
  if (!movable || movedMessage === null) {
    if (overlapHint) toast.success(successMessage, { description: overlapHint })
    else toast.success(successMessage)
    return
  }
  const description = overlapHint ?? bayBookedHint(t, target, updated)
  toastSuccessWithUndo(movedMessage, t('board.undoMove'), () => undo(movable), undefined, undefined, description)
}

export function useWorkshopBoardAssignment(
  viewMode: BoardViewMode,
  context: BoardHandoverContext = NO_HANDOVER_CONTEXT,
) {
  const { t } = useTranslation('workshop')
  const { mutateAsync } = useAssignBoard()
  const [pendingMoves, setPendingMoves] = React.useState<PendingBoardMoves>(new Map())
  const [pendingHandover, setPendingHandover] = React.useState<PendingHandover | null>(null)
  const [pendingBayRemoval, setPendingBayRemoval] = React.useState<PendingHandover | null>(null)
  const inFlight = React.useRef(new Set<string>())
  const { orders, mechanicNameById, presenceByMechanicId } = context

  const buildHandoverRequest = React.useCallback(
    (orderId: string, target: BoardAssignmentTarget | null, taskTitles: string[]): BoardHandoverRequest => {
      const order = orders.find((candidate) => candidate.id === orderId)
      const fromName = order?.mechanicId ? (mechanicNameById.get(order.mechanicId) ?? null) : null
      const toName = target ? (mechanicNameById.get(target.id) ?? target.label) : t('board.unassigned')
      return { fromName, toName, taskTitles }
    },
    [mechanicNameById, orders, t],
  )

  const executeRef = React.useRef<(
    orderId: string,
    target: BoardAssignmentTarget | null,
    payload: AssignBoardPayload,
    clearKind?: BoardAssignmentKind,
    undoable?: boolean,
  ) => void>(() => undefined)

  /** Puts the order back on the mechanic or bay it had before the move (PATCH with the old value, null = unassigned). */
  const undoMove = React.useCallback(
    (previous: BoardOrder, payload: AssignBoardPayload) => {
      if (payload.mechanicId !== undefined) {
        const id = previous.mechanicId ?? null
        const target = id ? { kind: 'mechanic' as const, id, label: mechanicNameById.get(id) ?? '' } : null
        // Undo expects what the move wrote: a later change by someone else stays (AUT-3747).
        const undo = { orderId: previous.id, mechanicId: id, expectedMechanicId: payload.mechanicId }
        executeRef.current(previous.id, target, undo, id ? undefined : 'mechanic', false)
        return
      }
      const id = previous.bayId ?? null
      const target = id ? { kind: 'bay' as const, id, label: '' } : null
      const undo = { orderId: previous.id, bayId: id, expectedBayId: payload.bayId }
      executeRef.current(previous.id, target, undo, id ? undefined : 'bay', false)
    },
    [mechanicNameById],
  )

  const execute = React.useCallback(
    (
      orderId: string,
      target: BoardAssignmentTarget | null,
      payload: AssignBoardPayload,
      clearKind?: BoardAssignmentKind,
      undoable = true,
    ) => {
      // One move per card at a time: the second drop would be validated against a board the first has not changed yet.
      if (inFlight.current.has(orderId)) return
      const presence = target?.kind === 'mechanic' ? presenceByMechanicId?.get(target.id) : undefined

      inFlight.current.add(orderId)
      setPendingMoves((previous) =>
        new Map(previous).set(orderId, target?.id ?? WORKSHOP_BOARD_UNASSIGNED_COLUMN_ID),
      )
      mutateAsync(payload)
        .then((updated) => {
          showBoardMovedToast({
            t,
            target,
            payload,
            clearKind,
            viewMode,
            previous: orders.find((candidate) => candidate.id === orderId),
            undoable,
            presence,
            updated,
            undo: (previous) => undoMove(previous, payload),
          })
        })
        .catch((error: unknown) => {
          // The server knows about open labor time the board data does not show: ask now.
          if (!payload.handover && getErrorCode(error) === BOARD_HANDOVER_CONFIRMATION_CODE) {
            setPendingHandover({
              orderId,
              target,
              payload,
              clearKind,
              request: buildHandoverRequest(orderId, target, []),
            })
            return
          }
          const orderNumber = orders.find((candidate) => candidate.id === orderId)?.orderNumber
          toast.error(getBoardAssignErrorMessage(t, error, orderNumber))
        })
        .finally(() => {
          inFlight.current.delete(orderId)
          setPendingMoves((previous) => {
            const next = new Map(previous)
            next.delete(orderId)
            return next
          })
        })
    },
    [buildHandoverRequest, mutateAsync, orders, presenceByMechanicId, t, undoMove, viewMode],
  )
  React.useEffect(() => {
    executeRef.current = execute
  }, [execute])

  const assign = React.useCallback(
    (orderId: string, target: BoardAssignmentTarget | null, clearKind?: BoardAssignmentKind) => {
      const order = orders.find((candidate) => candidate.id === orderId)
      const payload = withExpectedBoardState(buildBoardAssignPayload(orderId, target, viewMode, clearKind), order)
      if (isScheduledBayRemoval(order, payload) && !inFlight.current.has(orderId)) {
        setPendingBayRemoval({
          orderId,
          target,
          payload,
          clearKind,
          request: { fromName: null, toName: order?.orderNumber ?? '', taskTitles: [] },
        })
        return
      }
      const taskTitles = findStartedTaskTitles(order, payload)
      if (taskTitles.length > 0 && !inFlight.current.has(orderId)) {
        setPendingHandover({
          orderId,
          target,
          payload,
          clearKind,
          request: buildHandoverRequest(orderId, target, taskTitles),
        })
        return
      }
      execute(orderId, target, payload, clearKind)
    },
    [buildHandoverRequest, execute, orders, viewMode],
  )

  const confirmHandover = React.useCallback(
    (handover: BoardHandoverMode) => {
      if (!pendingHandover) return
      setPendingHandover(null)
      execute(
        pendingHandover.orderId,
        pendingHandover.target,
        { ...pendingHandover.payload, handover },
        pendingHandover.clearKind,
      )
    },
    [execute, pendingHandover],
  )

  const cancelHandover = React.useCallback(() => setPendingHandover(null), [])

  const confirmBayRemoval = React.useCallback(() => {
    if (!pendingBayRemoval) return
    setPendingBayRemoval(null)
    execute(pendingBayRemoval.orderId, pendingBayRemoval.target, pendingBayRemoval.payload, pendingBayRemoval.clearKind)
  }, [execute, pendingBayRemoval])

  const cancelBayRemoval = React.useCallback(() => setPendingBayRemoval(null), [])

  return {
    assign,
    pendingMoves,
    handoverRequest: pendingHandover?.request ?? null,
    confirmHandover,
    cancelHandover,
    bayRemovalOrderNumber: pendingBayRemoval?.request.toName ?? null,
    confirmBayRemoval,
    cancelBayRemoval,
  }
}
