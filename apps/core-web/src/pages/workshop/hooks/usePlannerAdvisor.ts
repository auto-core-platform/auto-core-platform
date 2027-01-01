import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

import { parsePlannerAdvisor } from '@/features/workshop/planner/planner-advisor'

/** AUT-4906: the chosen service advisor lives in the URL (`advisor`), so it survives reload, back and a shared link. */
export function usePlannerAdvisor() {
  const [searchParams, setSearchParams] = useSearchParams()
  const advisor = parsePlannerAdvisor(searchParams.get('advisor'))
  const setAdvisor = useCallback(
    (value: string | undefined) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          if (value) next.set('advisor', value)
          else next.delete('advisor')
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  return { advisor, setAdvisor }
}
