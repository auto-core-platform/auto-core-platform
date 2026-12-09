import { useCallback, useState } from 'react'
import type { PartsRequisition } from '@/api/types'

/** A requisition that was raised but whose purchase order failed: kept until the order succeeds. */
export type PendingRequisition = {
  brandId: number
  make: string
  requisition: PartsRequisition
  /** Confirmed unit cost per workshop line, so a retry never depends on the current queue. */
  unitCostByLine: Record<string, number>
}

const STORAGE_KEY = 'shortage-pending-requisitions'

function readStored(): PendingRequisition[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as PendingRequisition[]) : []
  } catch {
    return []
  }
}

function writeStored(entries: PendingRequisition[]) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
  } catch {
    // Storage is a convenience for reloads; the page state still holds the entries.
  }
}

/** Pending requisitions per vehicle-make brand; survives a reload or leaving the page within the tab. */
export function usePendingRequisitions() {
  const [entries, setEntries] = useState<PendingRequisition[]>(readStored)

  const update = useCallback((change: (current: PendingRequisition[]) => PendingRequisition[]) => {
    setEntries((current) => {
      const next = change(current)
      writeStored(next)
      return next
    })
  }, [])

  const add = useCallback(
    (entry: PendingRequisition) => update((current) => [...current.filter((item) => item.brandId !== entry.brandId), entry]),
    [update],
  )
  const clear = useCallback(
    (brandId: number) => update((current) => current.filter((item) => item.brandId !== brandId)),
    [update],
  )
  return { entries, add, clear }
}
