import { useCallback, useEffect, useRef, useState } from 'react'
import { useCreateArrivalCheck, type CreateArrivalCheckInput } from '@/api/vehicle-arrival'
import { getErrorMessage } from '@/lib/error-utils'

/** A rejected `fetch` (no network) is a TypeError; an answer of the API is not. */
function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError || !navigator.onLine
}

/**
 * Sends the check. Without a network the input (with its photos) is kept and sent again when the network is back;
 * the request id keeps a second send from creating a second check. An edit drops the kept input (`discard`), and
 * other content gets another id, so the server never answers it with the check it already stored.
 */
export function useArrivalSend(onSaved: (input: CreateArrivalCheckInput) => void, fallbackMessage: string) {
  const create = useCreateArrivalCheck()
  const [unsent, setUnsent] = useState<CreateArrivalCheckInput | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { mutateAsync } = create
  const attempt = useRef<{ content: string; id: string } | null>(null)

  const discard = useCallback(() => {
    setUnsent(null)
    setError(null)
  }, [])

  const send = useCallback(
    async (next: CreateArrivalCheckInput) => {
      const { client_request_id: firstId, ...rest } = next
      const content = JSON.stringify(rest)
      const previous = attempt.current
      const id = !previous ? firstId : previous.content === content ? previous.id : crypto.randomUUID()
      attempt.current = { content, id }
      const input = { ...next, client_request_id: id }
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

  return { send, discard, unsent, error, saving: create.isPending }
}
