import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'

/** How long the success toast offers "Rückgängig" (AUT-2708). */
export const PART_LINE_UNDO_MS = 10_000

type PartLineUndo = { label: string; run: () => Promise<unknown>; done: string; failed: string }

/** Runs a part-line mutation and answers with a success or an error toast (AUT-2404); `undo` adds a timed "Rückgängig". */
export async function runPartLineAction(
  action: () => Promise<unknown>,
  success: string,
  failed: string,
  undo?: PartLineUndo,
): Promise<void> {
  try {
    await action()
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, failed))
    return
  }
  if (!undo) {
    toast.success(success)
    return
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
}
