import { useState } from 'react'

type Loaded<T> = { key: string; page: number; rows: T[] }

export type HistoryPages<T> = {
  rows: T[]
  totalCount: number
  hasMore: boolean
  isLoadingMore: boolean
  loadFailed: boolean
  loadMore: () => void
}

/** The history rows of a detail response plus the pages loaded on demand. */
export function useHistoryPages<T extends { id: string }>(
  recordId: string,
  firstPage: T[],
  total: number | undefined,
  fetchPage: (recordId: string, page: number) => Promise<T[]>,
): HistoryPages<T> {
  // Later pages belong to one record and one total: a refetch with a new total shifts the pages, so they restart.
  const key = `${recordId}:${total ?? ''}`
  const [loaded, setLoaded] = useState<Loaded<T>>({ key, page: 1, rows: [] })
  const extra = loaded.key === key ? loaded : { key, page: 1, rows: [] as T[] }
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)

  const firstIds = new Set(firstPage.map((row) => row.id))
  const rows = [...firstPage, ...extra.rows.filter((row) => !firstIds.has(row.id))]
  const totalCount = total ?? rows.length

  const loadMore = () => {
    if (isLoadingMore) return
    setIsLoadingMore(true)
    setLoadFailed(false)
    const nextPage = extra.page + 1
    fetchPage(recordId, nextPage)
      .then((result) =>
        setLoaded((current) => {
          const base = current.key === key ? current : { key, page: 1, rows: [] as T[] }
          if (base.page + 1 !== nextPage) return current
          return { key, page: nextPage, rows: [...base.rows, ...result] }
        }),
      )
      .catch(() => setLoadFailed(true))
      .finally(() => setIsLoadingMore(false))
  }

  return { rows, totalCount, hasMore: rows.length < totalCount, isLoadingMore, loadFailed, loadMore }
}
