import { toast } from 'sonner'

/**
 * Click handler for a main action: saves open changes first, then runs the action.
 * When saving fails or the input is invalid, the reason is shown as a toast and the action does not run.
 */
export async function runAfterSave<T>(
  flush: () => Promise<boolean>,
  action: () => Promise<T> | T,
  /** Shown when saving did not work; leave out when `flush` already reported the reason. */
  blockedMessage?: string,
): Promise<{ ran: boolean; result?: T }> {
  const saved = await flush()
  if (!saved) {
    if (blockedMessage) toast.error(blockedMessage)
    return { ran: false }
  }
  return { ran: true, result: await action() }
}
