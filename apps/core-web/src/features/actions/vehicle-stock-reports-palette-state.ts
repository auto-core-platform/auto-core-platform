import { useEffect, useSyncExternalStore } from 'react'

import type { VehicleStockReportsActionRecord } from './vehicle-stock-reports-actions'

const DEFAULT_RECORD: VehicleStockReportsActionRecord = { tab: 'age', page: 1, pageCount: 0 }
const listeners = new Set<() => void>()
let current: VehicleStockReportsActionRecord = DEFAULT_RECORD

function set(next: VehicleStockReportsActionRecord) {
  current = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The mounted reports page publishes its live state so Cmd+K shows the same enabled state as the page buttons. */
export function usePublishVehicleStockReportsRecord(tab: VehicleStockReportsActionRecord['tab'], page: number, pageCount: number, rangeInvalid = false) {
  useEffect(() => {
    set({ tab, page, pageCount, rangeInvalid })
  }, [tab, page, pageCount, rangeInvalid])
  useEffect(() => () => set(DEFAULT_RECORD), [])
}

export function useVehicleStockReportsPaletteRecord(): VehicleStockReportsActionRecord {
  return useSyncExternalStore(subscribe, () => current, () => DEFAULT_RECORD)
}
