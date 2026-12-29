import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

/** AUT-4026: a `?page=` behind the end of an offset list becomes the last page, without a history step of its own. */
export function useLastPageRedirect(lastPage: number | undefined) {
  const [, setSearchParams] = useSearchParams()
  useEffect(() => {
    if (lastPage === undefined) return
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (lastPage > 1) next.set('page', String(lastPage))
        else next.delete('page')
        return next
      },
      { replace: true },
    )
  }, [lastPage, setSearchParams])
}
