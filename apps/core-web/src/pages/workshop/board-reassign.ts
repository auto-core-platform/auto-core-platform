import type { TFunction } from 'i18next'
import type { ReassignBoardMove, ReassignBoardPreview } from '@/api/workshop'
import { getErrorMessage } from '@/lib/error-utils'

/** Rows the user changed: order id → mechanic id, '' = leave the order where it is. */
export type ReassignChoices = Readonly<Record<string, string>>

export function chosenMechanicId(order: ReassignBoardPreview['orders'][number], choices: ReassignChoices): string {
  return choices[order.orderId] ?? order.suggestedMechanicId ?? ''
}

export function buildReassignMoves(
  preview: ReassignBoardPreview,
  mechanicId: string,
  choices: ReassignChoices,
): ReassignBoardMove[] {
  return preview.orders.flatMap((order) => {
    const target = chosenMechanicId(order, choices)
    if (!target) return []
    return [{
      orderId: order.orderId,
      expectedMechanicId: mechanicId,
      mechanicId: target,
      ...(order.runningTime && { endRunningTime: true }),
    }]
  })
}

/** Back to the absent mechanic; only orders nobody changed since. Ended labor time stays ended. */
export function reverseReassignMoves(moves: ReassignBoardMove[]): ReassignBoardMove[] {
  return moves.map((move) => ({
    orderId: move.orderId,
    expectedMechanicId: move.mechanicId,
    mechanicId: move.expectedMechanicId,
  }))
}

type RowError = { orderId?: string; orderNumber?: string }

/** The failing row the server names in its error body. */
function rowErrorOf(error: unknown): RowError | undefined {
  return (error as { data?: RowError } | null)?.data
}

export function failedReassignOrderId(error: unknown): string | null {
  return rowErrorOf(error)?.orderId ?? null
}

/** "WO-1: reason" for a failing row, the plain reason otherwise. */
export function reassignErrorMessage(t: TFunction<'workshop'>, error: unknown): string {
  const orderNumber = rowErrorOf(error)?.orderNumber
  const message = getErrorMessage(error, t('board.assignError'), { orderNumber })
  // Some texts name the order themselves.
  if (!orderNumber || message.includes(orderNumber)) return message
  return t('board.bulkReassign.rowError', { orderNumber, message })
}
