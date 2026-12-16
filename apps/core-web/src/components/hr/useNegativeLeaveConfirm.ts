import * as React from 'react'

import type { Employee } from '@/api/employees'
import { daysToMinutes, projectedLeaveRemaining } from '@/lib/hr-leave-minutes'

/** Asks before an allowance below the booked leave is saved; the save itself is never blocked. */
export function useNegativeLeaveConfirm(
  employee: Employee | null,
  allowanceDays: string,
  avgMinutes: number,
  save: () => Promise<void>,
) {
  const [pendingRemaining, setPendingRemaining] = React.useState<number | null>(null)

  const requestSave = React.useCallback(async () => {
    const days = Number(allowanceDays.trim())
    if (employee && allowanceDays.trim() && Number.isFinite(days) && days >= 0) {
      const remaining = projectedLeaveRemaining(employee, daysToMinutes(days, avgMinutes))
      if (remaining !== null && remaining < 0) {
        setPendingRemaining(remaining)
        return
      }
    }
    await save()
  }, [allowanceDays, avgMinutes, employee, save])

  const confirm = React.useCallback(async () => {
    setPendingRemaining(null)
    await save()
  }, [save])

  const cancel = React.useCallback(() => setPendingRemaining(null), [])

  return { pendingRemaining, requestSave, confirm, cancel }
}
