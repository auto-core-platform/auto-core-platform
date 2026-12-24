import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

import type { PickListWhen } from '@/api/workshop'

const WHEN_PARAM = 'when'

/** The day filter lives in the URL, so reload and back keep it; anything unknown means "Alle". */
export function usePickQueueWhen(onChanged: () => void) {
  const [searchParams, setSearchParams] = useSearchParams()
  const raw = searchParams.get(WHEN_PARAM)
  const when: PickListWhen = raw === 'today' || raw === 'tomorrow' ? raw : 'all'

  const setWhen = useCallback(
    (next: PickListWhen) => {
      onChanged()
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current)
          if (next === 'all') params.delete(WHEN_PARAM)
          else params.set(WHEN_PARAM, next)
          params.delete('page')
          return params
        },
        { replace: true },
      )
    },
    [onChanged, setSearchParams],
  )

  return [when, setWhen] as const
}
