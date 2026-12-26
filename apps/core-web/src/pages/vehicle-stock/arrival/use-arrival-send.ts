import { useCallback, useEffect, useState } from 'react'
import { useCreateArrivalCheck, type CreateArrivalCheckInput } from '@/api/vehicle-arrival'
import { getErrorMessage } from '@/lib/error-utils'

/** A rejected `fetch` (no network) is a TypeError; an answer of the API is not. */
function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError || !navigator.onLine
}

/**
 * Sends the check. Without a network the input (with its photos) is kept and sent again when the network is back;
 * the request id keeps a second send from creating a second check.
 */
export function useArrivalSend(onSaved: (input: CreateArrivalCheckInput) => void, fallbackMessage: string) {
  const create = useCreateArrivalCheck()
  const [unsent, setUnsent] = useState<CreateArrivalCheckInput | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { mutateAsync } = create

  const send = useCallback(
    async (input: CreateArrivalCheckInput) => {
      setError(null)
      try {
        await mutateAsync(input)
        setUnsent(null)
        onSaved(input)
      } catch (failure) {
        if (isNetworkError(failure)) {
          setUnsent(input)
          return
        }
        setUnsent(null)
        setError(getErrorMessage(failure, fallbackMessage))
      }
    },
    [mutateAsync, onSaved, fallbackMessage],
  )

  useEffect(() => {
    if (!unsent) return
    const retry = () => void send(unsent)
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('online', retry)
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('online', retry)
      window.removeEventListener('beforeunload', warn)
    }
  }, [unsent, send])

  return { send, unsent, error, saving: create.isPending }
}
