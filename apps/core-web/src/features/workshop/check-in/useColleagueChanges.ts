import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { workshopCheckInKeys } from '@/api/workshop-check-in'
import type { CheckInSendTurn } from './check-in-send'

type Options = {
  orderId: string
  /** Of the record the page shows. */
  revision: number | undefined
  turn: CheckInSendTurn
}

/**
 * The record names neither checklist answers nor photos. Both are loaded again when its revision moved by more than
 * this device's own sends, because a colleague may have changed them.
 */
export function useColleagueChanges({ orderId, revision, turn }: Options) {
  const queryClient = useQueryClient()
  const seenRef = useRef<number | null>(null)
  /** Stays set while loading and after a failure: the page may show an old version. */
  const outdatedRef = useRef(false)

  const reload = useCallback(async () => {
    const keys = [workshopCheckInKeys.inspection(orderId), workshopCheckInKeys.media(orderId)]
    await Promise.all(keys.map((queryKey) => queryClient.refetchQueries({ queryKey }, { throwOnError: true })))
    outdatedRef.current = false
  }, [orderId, queryClient])

  const notice = useCallback(
    (current: number) => {
      const seen = seenRef.current
      seenRef.current = Math.max(seen ?? 0, current)
      const outdated =
        seen === null
          ? // Opened again: the cached checklist may be older than the record.
            queryClient.getQueryData(workshopCheckInKeys.inspection(orderId)) !== undefined ||
            queryClient.getQueryData(workshopCheckInKeys.media(orderId)) !== undefined
          : current > turn.revision(seen)
      if (outdated) outdatedRef.current = true
      return outdated
    },
    [orderId, queryClient, turn],
  )

  useEffect(() => {
    // A failure is not lost: completing loads again.
    if (revision !== undefined && notice(revision)) void reload().catch(() => undefined)
  }, [revision, notice, reload])

  /** Before completing on `current`: true when changes had to be loaded that the customer may not have seen. */
  const loadUnseen = async (current: number) => {
    notice(current)
    if (!outdatedRef.current) return false
    await reload()
    return true
  }

  return { loadUnseen }
}
