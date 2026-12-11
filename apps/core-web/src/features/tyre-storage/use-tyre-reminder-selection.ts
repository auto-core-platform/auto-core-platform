import { useCallback, useMemo, useState } from 'react'

import type { TyreSet } from '@/api/tyre-storage'

/** The API mails at most this many sets per request. */
export const TYRE_REMINDER_MAX_SETS = 200

/** Checked due sets for the reminder mail. Ids of rows that left the list drop out by themselves. */
export function useTyreReminderSelection(rows: TyreSet[]) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const selectedIds = useMemo(() => rows.map((row) => row.id).filter((id) => checked.has(id)), [rows, checked])

  const toggle = useCallback((id: string) => {
    setChecked((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const setAll = useCallback(
    (on: boolean) => setChecked(on ? new Set(rows.map((row) => row.id)) : new Set()),
    [rows],
  )
  const clear = useCallback(() => setChecked(new Set()), [])

  return {
    selectedIds,
    allSelected: rows.length > 0 && selectedIds.length === rows.length,
    toggle,
    setAll,
    clear,
  }
}
