import * as React from 'react'

import type { Employee } from '@/api/employees'
import { daysToMinutes, projectedLeaveRemaining } from '@/lib/hr-leave-minutes'
import { leaveDaysInputValue } from '@/components/hr/useEmployeeTableActions'

function parseDraftMinutes(days: string, avgMinutes: number): number | null {
  const parsed = Number(days.trim())
  return days.trim() && Number.isFinite(parsed) && parsed >= 0 ? daysToMinutes(parsed, avgMinutes) : null
}

/** Asks before an allowance below the booked leave is saved; the save itself is never blocked. */
export function useNegativeLeaveConfirm(
  employee: Employee | null,
  allowanceDays: string,
  carryoverDays: string,
  avgMinutes: number,
  save: () => Promise<void>,
) {
  const [pendingRemaining, setPendingRemaining] = React.useState<number | null>(null)

  const requestSave = React.useCallback(async () => {
    if (employee) {
      const remaining = projectedLeaveRemaining(
        employee,
        parseDraftMinutes(allowanceDays, avgMinutes),
        // An untouched, rounded carryover input must not count as a change (same rule as the carryover save).
        carryoverDays.trim() === leaveDaysInputValue(employee.carryoverMinutes, employee.averageWorkdayMinutes)
          ? null
          : parseDraftMinutes(carryoverDays, employee.averageWorkdayMinutes),
      )
      if (remaining !== null && remaining < 0) {
        setPendingRemaining(remaining)
        return
      }
    }
    await save()
  }, [allowanceDays, avgMinutes, carryoverDays, employee, save])

  const confirm = React.useCallback(async () => {
    setPendingRemaining(null)
    await save()
  }, [save])

  const cancel = React.useCallback(() => setPendingRemaining(null), [])

  return { pendingRemaining, requestSave, confirm, cancel }
}
