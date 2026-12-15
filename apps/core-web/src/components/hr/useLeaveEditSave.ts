import { useState } from 'react'

import { type LeaveRequest, useCancelLeave, useCreateEmployeeLeave, useUpdateLeave } from '@/api/hr'
import { splitLeaveRangeByYear } from './leave-edit-split'

type SaveInput = { startOn: string; endOn: string; note: string }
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
      await updateLeave.mutateAsync({ id: booking.id, data: { startOn: booking.startOn, endOn: booking.endOn, note: booking.note ?? '' } })
      return true
    } catch {
      return false
    }
  }

  const bookableType = booking.leaveType === 'ABSENT' ? undefined : booking.leaveType
  // An absence recorded from attendance cannot be booked anew, so its range is never split.
  const canSplit = bookableType !== undefined

  const save = async ({ startOn, endOn, note }: SaveInput): Promise<LeaveEditSaveResult> => {
    const [first, ...later] = canSplit ? splitLeaveRangeByYear(startOn, endOn) : [{ startOn, endOn }]
    setIsPending(true)
    try {
      try {
        await updateLeave.mutateAsync({ id: booking.id, data: { startOn: first.startOn, endOn: first.endOn, note } })
      } catch (error) {
        return { ok: false, error }
      }
      const createdIds: string[] = []
      try {
        for (const part of later) {
          const created = await createLeave.mutateAsync({
            employeeId: booking.employeeId,
            leaveType: bookableType,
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
