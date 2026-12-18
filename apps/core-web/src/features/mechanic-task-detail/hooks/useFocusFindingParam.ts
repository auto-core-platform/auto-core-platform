import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

import { focusFindingNotes } from '../focus-finding'

/** The "+ Befund" entry (`?finding=1`) lands on the open task with the finding notes focused; the param is then dropped. */
export function useFocusFindingParam(ready: boolean) {
  const [params, setParams] = useSearchParams()
  const wanted = ready && params.get('finding') === '1'

  useEffect(() => {
    if (!wanted) return
    focusFindingNotes()
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('finding')
        return next
      },
      { replace: true },
    )
  }, [wanted, setParams])
}
