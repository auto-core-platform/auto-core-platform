import type { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { workshopKeys } from '@/api/workshop'
import { getErrorCode, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { normalizeApiError } from '@/api/api-error'
import { isNetworkError } from '@/api/network-error'
import type { WorkshopRequiredPartLine } from '@/features/workshop/pick-utils'

export interface PickLineError {
  lineId: string
  /** Whole units that can still be picked; null when the server did not say or nothing is left. */
  available: number | null
}

const PICK_LINE_ERROR_CODES = new Set([
  'WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED',
  'WORKSHOP_PICK_QUANTITY_EXCEEDS_LINE',
  'WORKSHOP_PICK_STAGING_INCOMPLETE',
  'WORKSHOP_PICK_INSUFFICIENT_STOCK',
  'WORKSHOP_PICK_QUANTITY_NOT_WHOLE',
  'PICK_STOCK_SHORTAGE',
])

/** First quantity the server named (pickable, open or available), floored to whole units; NaN when none. */
function wholePickable(...candidates: Array<string | undefined>): number {
  return Math.floor(Number(candidates.find((value) => value !== undefined)))
}

/** Maps a coded pick failure to the drawer row it concerns (by line id, else by part number). */
function resolvePickLineError(
  error: unknown,
  lines: WorkshopRequiredPartLine[],
): PickLineError | null {
  const normalized = normalizeApiError(error)
  if (!normalized?.code || !PICK_LINE_ERROR_CODES.has(normalized.code)) return null
  const { lineId, itemNo, available, pickable, open } = normalized.params
  const line = lines.find(
    (candidate) =>
      candidate.workshopTaskLineItemId === lineId || (!lineId && candidate.itemNo === itemNo),
  )
  if (!line) return null
  // Stock-level shortfalls are reported per part number and location: with several lines for the same part the
  // available quantity (`pickable` = open reservation + free stock, when the server names it) cannot be attributed to one line, so mark the row but do not offer a quantity.
  const sharesPart = !lineId && lines.filter((candidate) => candidate.itemNo === itemNo).length > 1
  const whole = wholePickable(pickable, open, available)
  return {
    lineId: line.workshopTaskLineItemId,
    available: !sharesPart && Number.isFinite(whole) && whole > 0 ? whole : null,
  }
}

export interface PickFailureContext {
  error: unknown
  orderId: string
  lines: WorkshopRequiredPartLine[]
  /** Translated fallbacks for conflict, missing order, lost answer and any other failure. */
  texts: { conflict: string; notFound: string; failed: string; noAnswer: string }
  queryClient: QueryClient
  onClose: () => void
  onLineError: (error: PickLineError & { text: string }) => void
}

/** Only the real version conflict (or an uncoded 409) says "changed by another user"; other coded conflicts name their cause. */
function handlePickConflict({ error, orderId, texts, queryClient }: PickFailureContext) {
  const code = getErrorCode(error)
  const isVersionConflict = !code || code === 'HTTP_409' || code === 'WORKSHOP_PICK_CHANGED_CONCURRENTLY'
  toast.error(isVersionConflict ? texts.conflict : getErrorMessage(error, texts.conflict))
  void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
}

/** AUT-4083: sent but unanswered may be booked all the same: never sent again on its own, but reloaded to check. */
function handleUnansweredPick({ orderId, texts, queryClient }: PickFailureContext) {
  toast.error(texts.noAnswer)
  void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.pickAvailability(orderId) })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
}

/** Reports a failed pick: conflicts refetch, a missing order closes the drawer, a short line is marked in its row. */
export function handlePickFailure(context: PickFailureContext) {
  const { error, lines, texts } = context
  if (isNetworkError(error)) return handleUnansweredPick(context)
  const status = getErrorStatus(error)
  if (status === 409) return handlePickConflict(context)
  if (status === 404) {
    toast.error(getErrorMessage(error, texts.notFound))
    return context.onClose()
  }
  const message = getErrorMessage(error, texts.failed)
  const rowError = resolvePickLineError(error, lines)
  if (rowError) return context.onLineError({ ...rowError, text: message })
  toast.error(message)
}
