import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'

/** A step that asks before it runs: the confirmation closes afterwards, a failure is said as a toast. */
export function useAskFirst(run: () => Promise<unknown>, failedMessage: string) {
  const [isOpen, setOpen] = useState(false)
  const request = useCallback(() => setOpen(true), [])

  const confirm = useCallback(async () => {
    try {
      await run()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, failedMessage))
    }
    setOpen(false)
  }, [run, failedMessage])

  return { isOpen, setOpen, request, confirm }
}
