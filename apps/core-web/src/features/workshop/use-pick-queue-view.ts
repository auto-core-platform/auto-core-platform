import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

export type PickQueueView = 'open' | 'staged'

const VIEW_PARAM = 'view'

/** "Offen / Bereitgelegt" lives in the URL, so reload, back and Cmd+K reach it (AUT-4092). */
export function usePickQueueView() {
  const [searchParams, setSearchParams] = useSearchParams()
  const view: PickQueueView = searchParams.get(VIEW_PARAM) === 'staged' ? 'staged' : 'open'

  const setView = useCallback(
    (next: PickQueueView) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current)
          if (next === 'open') params.delete(VIEW_PARAM)
          else params.set(VIEW_PARAM, next)
          return params
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  return [view, setView] as const
}
