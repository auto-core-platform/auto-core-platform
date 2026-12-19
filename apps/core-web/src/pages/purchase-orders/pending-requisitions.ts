import { useCallback, useState } from 'react'
import type { PartsRequisition } from '@/api/types'
import { shortageGroupKey } from './shortage-groups'

/** A requisition that was raised but whose purchase order failed: kept until the order succeeds. */
export type PendingRequisition = {
  brandId: number | null
  make: string
  requisition: PartsRequisition
  /** Confirmed unit cost per workshop line, so a retry never depends on the current queue. */
  unitCostByLine: Record<string, number>
  /** Article brands of the raised lines (AUT-2757); the retry offers vendors that carry all of them. */
  articleBrandIds?: number[]
}

/** Registered in `TENANT_SESSION_STORAGE_PREFIXES`: dropped on logout, user change and tenant or site switch. */
export const PENDING_REQUISITIONS_STORAGE_KEY = 'acp.shortage-pending-requisitions.v1'

export function pendingKey(entry: Pick<PendingRequisition, 'brandId' | 'make'>) {
  return shortageGroupKey(entry.brandId, entry.make)
}

function isBrandId(value: unknown) {
  return value === null || typeof value === 'number'
}

function isPendingRequisition(value: unknown): value is PendingRequisition {
  const entry = value as Partial<PendingRequisition> | null
  return (
    typeof entry === 'object' &&
    entry !== null &&
    isBrandId(entry.brandId) &&
    typeof entry.make === 'string' &&
    typeof entry.unitCostByLine === 'object' &&
    entry.unitCostByLine !== null &&
    typeof entry.requisition === 'object' &&
    entry.requisition !== null &&
    typeof entry.requisition.id === 'string' &&
    Array.isArray(entry.requisition.lines)
  )
}

function readStored(): PendingRequisition[] {
  try {
    const raw = window.sessionStorage.getItem(PENDING_REQUISITIONS_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter(isPendingRequisition) : []
  } catch {
    return []
  }
}

function writeStored(entries: PendingRequisition[]) {
  try {
    window.sessionStorage.setItem(PENDING_REQUISITIONS_STORAGE_KEY, JSON.stringify(entries))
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
    (entry: PendingRequisition) =>
      update((current) => [...current.filter((item) => pendingKey(item) !== pendingKey(entry)), entry]),
    [update],
  )
  const clear = useCallback(
    (key: string) => update((current) => current.filter((item) => pendingKey(item) !== key)),
    [update],
  )
  return { entries, add, clear }
}
