import { useState } from 'react'

import { type LeaveRequest, useCancelLeave, useCreateEmployeeLeave, useUpdateLeave } from '@/api/hr'
import { type LeaveDayPart, effectiveDayPart } from './leave-day-part'
import { splitLeaveRangeByYear } from './leave-edit-split'
import type { BookableLeaveType } from './leave-type'

type SaveInput = { startOn: string; endOn: string; note: string; leaveType?: BookableLeaveType; dayPart: LeaveDayPart }
export type LeaveEditSaveResult = { ok: true } | { ok: false; error: unknown; rolledBack?: boolean }

/**
 * Saves an edited booking. A range over New Year keeps the booking up to 31.12. and books the
 * later years as new bookings (same split as booking anew; each year checks its own balance).
 * If a later part is rejected, the earlier steps are undone so nothing is half saved.
 */
export function useLeaveEditSave(booking: LeaveRequest) {
  const updateLeave = useUpdateLeave()
  const createLeave = useCreateEmployeeLeave()
  const cancelLeave = useCancelLeave()
  const [isPending, setIsPending] = useState(false)

  const restore = async (createdIds: string[]): Promise<boolean> => {
    try {
      for (const id of createdIds) await cancelLeave.mutateAsync({ id })
      const { startOn, endOn, dayPart } = booking
      await updateLeave.mutateAsync({ id: booking.id, data: { startOn, endOn, note: booking.note ?? '', leaveType: bookableType, dayPart } })
      return true
    } catch {
      return false
    }
  }

  const bookableType = booking.leaveType === 'ABSENT' ? undefined : booking.leaveType
  // An absence recorded from attendance cannot be booked anew, so its range is never split.
  const canSplit = bookableType !== undefined

  const save = async ({ startOn, endOn, note, leaveType, dayPart }: SaveInput): Promise<LeaveEditSaveResult> => {
    const [first, ...later] = canSplit ? splitLeaveRangeByYear(startOn, endOn) : [{ startOn, endOn }]
    setIsPending(true)
    try {
      try {
        // The day part follows the whole range: a single-day first part of a longer leave is a full day.
        const change = { leaveType, dayPart: effectiveDayPart(dayPart, startOn, endOn) }
        await updateLeave.mutateAsync({ id: booking.id, data: { startOn: first.startOn, endOn: first.endOn, note, ...change } })
      } catch (error) {
        return { ok: false, error }
      }
      const createdIds: string[] = []
      try {
        for (const part of later) {
          const created = await createLeave.mutateAsync({
            employeeId: booking.employeeId,
            leaveType,
            startOn: part.startOn,
            endOn: part.endOn,
            ...(note ? { note } : {}),
          })
          createdIds.push(created.id)
        }
      } catch (error) {
        return { ok: false, error, rolledBack: await restore(createdIds) }
      }
      return { ok: true }
    } finally {
      setIsPending(false)
    }
  }

  return { save, isPending, canSplit }
}
