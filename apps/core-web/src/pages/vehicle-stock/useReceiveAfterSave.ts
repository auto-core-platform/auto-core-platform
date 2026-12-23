import { useCallback, useRef } from 'react'
import { toast } from 'sonner'

type Options = {
  flush: () => Promise<boolean>
  receive: (purchaseId: string) => Promise<void>
  /** The form can be saved as it is. */
  complete: boolean
  form: object
  /** The stored draft in form shape, or null while it is not loaded. */
  stored: object | null
  incompleteReason: string
}

/**
 * "Einbuchen" stores what the form shows first. It does not receive when that fails, or when an edit cannot be stored,
 * because the stored values would differ from the shown ones. An unchanged stored draft with old invalid values goes to
 * the server, which names the problem.
 */
export function useReceiveAfterSave({ flush, receive, complete, form, stored, incompleteReason }: Options) {
  const running = useRef(false)
  const unstorableEdit = !complete && JSON.stringify(form) !== JSON.stringify(stored)
  return useCallback(
    async (purchaseId: string) => {
      if (unstorableEdit) {
        toast.error(incompleteReason)
        return
      }
      if (running.current) return
      running.current = true
      try {
        if (await flush()) await receive(purchaseId)
      } finally {
        running.current = false
      }
    },
    [flush, receive, unstorableEdit, incompleteReason],
  )
}
