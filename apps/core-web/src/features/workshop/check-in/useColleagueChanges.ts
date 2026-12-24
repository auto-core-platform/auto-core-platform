import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { workshopCheckInKeys } from '@/api/workshop-check-in'
import type { CheckInSendTurn } from './check-in-send'

type Options = {
  orderId: string
  /** Of the record the page shows. */
  revision: number | undefined
  turn: CheckInSendTurn
}

const partKeys = (orderId: string) => [workshopCheckInKeys.inspection(orderId), workshopCheckInKeys.media(orderId)]

/** How often each part has arrived. Unlike the end of a reload, this does not count a read that waits for the network. */
function arrivals(queryClient: QueryClient, orderId: string): Array<number | null> {
  return partKeys(orderId).map((queryKey) => {
    const query = queryClient.getQueryCache().find({ queryKey })
    return query && !query.isDisabled() ? query.state.dataUpdateCount : null
  })
}

/**
 * The record names neither checklist answers nor photos. Both are loaded again when its revision moved by more than
 * this device's own sends, because a colleague may have changed them.
 */
export function useColleagueChanges({ orderId, revision, turn }: Options) {
  const queryClient = useQueryClient()
  const seenRef = useRef<number | null>(null)
  /** Arrivals of each part when the change was noticed: the part is old until it arrives once more. */
  const oldRef = useRef<Array<number | null>>([])

  const oldKeys = useCallback(() => {
    const now = arrivals(queryClient, orderId)
    return partKeys(orderId).filter((_key, index) => now[index] !== null && now[index] === oldRef.current[index])
  }, [orderId, queryClient])

  const reload = useCallback(
    () => Promise.all(oldKeys().map((queryKey) => queryClient.refetchQueries({ queryKey }, { throwOnError: true }))),
    [oldKeys, queryClient],
  )

  const notice = useCallback(
    (current: number) => {
      const seen = seenRef.current
      seenRef.current = Math.max(seen ?? 0, current)
      if (seen !== null && current <= turn.revision(seen)) return
      // On opening, only what comes from the cache may be older than the record.
      oldRef.current = arrivals(queryClient, orderId).map((count) => (seen === null && count === 0 ? null : count))
    },
    [orderId, queryClient, turn],
  )

  useEffect(() => {
    if (revision === undefined) return
    notice(revision)
    // A failure is not lost: the part stays old and completing loads it again.
    void reload().catch(() => undefined)
  }, [revision, notice, reload])

  /** Before completing on `current`: true when changes had to be loaded that the customer may not have seen. */
  const loadUnseen = async (current: number) => {
    notice(current)
    if (oldKeys().length === 0) return false
    await reload()
    if (oldKeys().length > 0) throw new TypeError('Failed to fetch')
    return true
  }

  return { loadUnseen }
}
