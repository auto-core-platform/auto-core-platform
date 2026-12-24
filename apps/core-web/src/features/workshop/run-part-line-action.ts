import { toast } from 'sonner'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

/** How long the success toast offers "Rückgängig" (AUT-2708). */
export const PART_LINE_UNDO_MS = 10_000

type PartLineUndo = { label: string; run: () => Promise<unknown>; done: string; failed: string }

/**
 * Runs a part-line mutation and answers with a success or an error toast (AUT-2404); `undo` adds a timed "Rückgängig".
 * Resolves to false when the mutation failed.
 */
export async function runPartLineAction(
  action: () => Promise<unknown>,
  success: string,
  failed: string,
  undo?: PartLineUndo,
): Promise<boolean> {
  try {
    await action()
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, failed))
    return false
  }
  if (!undo) {
    toast.success(success)
    return true
  }
  toast.success(success, {
    duration: PART_LINE_UNDO_MS,
    action: {
      label: undo.label,
      onClick: () => {
        undo
          .run()
          .then(() => toast.success(undo.done))
          .catch((error: unknown) => toast.error(getErrorMessage(error, undo.failed)))
      },
    },
  })
  return true
}

/**
 * "Entnahme zurücknehmen". A part issued before the cutover has no booking to reverse: the server then wants the bin it
 * goes back into, and `askForBin` opens the dialog instead of an error (AUT-631).
 */
export async function runUndoIssue(
  undo: () => Promise<unknown>,
  texts: { done: string; failed: string },
  askForBin: () => void,
): Promise<void> {
  try {
    await undo()
    toast.success(texts.done)
  } catch (error: unknown) {
    if (getErrorCode(error) === 'WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED') askForBin()
    else toast.error(getErrorMessage(error, texts.failed))
  }
}
