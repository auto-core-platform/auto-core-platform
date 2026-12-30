import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { DocumentTotalsBarProps } from '@/components/document/DocumentTotalsBar'

/** The amounts of the bar at the bottom. Its button and the reason below it come from the steps of the page. */
export type PageTotals = Omit<DocumentTotalsBarProps, 'primaryAction' | 'disabledReason'>

interface TotalsStore {
  read: () => PageTotals | null
  report: (totals: PageTotals | null) => void
  subscribe: (listener: () => void) => () => void
}

function createTotalsStore(): TotalsStore {
  let current: PageTotals | null = null
  const listeners = new Set<() => void>()
  return {
    read: () => current,
    report: (totals) => {
      current = totals
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export const LiveTotalsContext = createContext<TotalsStore | null>(null)

/** One per page, held by the frame. */
export function useTotalsStore() {
  return useState(createTotalsStore)[0]
}

/** The amounts reported last; only the caller draws again when they change. */
export function useLiveTotals(store: TotalsStore) {
  return useSyncExternalStore(store.subscribe, store.read)
}

/**
 * For an editor inside a `RecordPage` with `totals="live"`: hands over what the lines add up to right now. Only the bar
 * draws again, not the page around the editor.
 */
export function useReportTotals(totals: PageTotals) {
  const store = useContext(LiveTotalsContext)
  // Before the browser paints, so the bar never shows the amounts of the previous key press.
  useLayoutEffect(() => {
    store?.report(totals)
  })
  useLayoutEffect(() => () => store?.report(null), [store])
}
