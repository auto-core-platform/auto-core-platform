import type { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { workshopKeys } from '@/api/workshop'
import { getErrorCode, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import {
  resolvePickLineError,
  type PickLineError,
  type WorkshopRequiredPartLine,
} from '@/features/workshop/pick-utils'

export interface PickFailureContext {
  error: unknown
  orderId: string
  lines: WorkshopRequiredPartLine[]
  /** Translated fallbacks for conflict, missing order and any other failure. */
  texts: { conflict: string; notFound: string; failed: string }
  queryClient: QueryClient
  onClose: () => void
  onLineError: (error: PickLineError & { text: string }) => void
}

function handlePickConflict({ error, orderId, texts, queryClient }: PickFailureContext) {
  const conflictText = texts.conflict
  toast.error(
    getErrorCode(error) === 'WORKSHOP_PICK_TOTE_MISMATCH'
      ? getErrorMessage(error, conflictText)
      : conflictText,
  )
  void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
}

/** Reports a failed pick: conflicts refetch, a missing order closes the drawer, a short line is marked in its row. */
export function handlePickFailure(context: PickFailureContext) {
  const { error, lines, texts } = context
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
