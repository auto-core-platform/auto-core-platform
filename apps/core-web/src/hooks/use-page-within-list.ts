import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

/** The paging part of the list's table props; a scrolled (cursor) list has no `pageCount`. */
type ListPaging = { pageCount?: number; hasUsableData?: boolean; isFetching?: boolean; isPlaceholderData?: boolean }

/**
 * A page past the end (a bill was paid, an old link) steps back to the last page instead of showing an empty list.
 * The URL entry is replaced, so Back does not return to the empty page.
 */
export function usePageWithinList(page: number, { pageCount, hasUsableData, isFetching, isPlaceholderData }: ListPaging) {
  const [, setSearchParams] = useSearchParams()
  const loaded = pageCount !== undefined && hasUsableData && !isFetching && !isPlaceholderData
  const lastPage = Math.max(1, pageCount ?? 1)
  const outOfRange = loaded && page > lastPage
  useEffect(() => {
    if (!outOfRange) return
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (lastPage > 1) next.set('page', String(lastPage))
        else next.delete('page')
        return next
      },
      { replace: true },
    )
  }, [outOfRange, lastPage, setSearchParams])
}
