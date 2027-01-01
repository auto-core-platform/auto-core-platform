import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

import { parsePlannerAdviser } from '@/features/workshop/planner/planner-adviser'

/** AUT-4906: the chosen service advisor lives in the URL (`adviser`), so it survives reload, back and a shared link. */
export function usePlannerAdviser() {
  const [searchParams, setSearchParams] = useSearchParams()
  const adviser = parsePlannerAdviser(searchParams.get('adviser'))
  const setAdviser = useCallback(
    (value: string | undefined) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          if (value) next.set('adviser', value)
          else next.delete('adviser')
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  return { adviser, setAdviser }
}
