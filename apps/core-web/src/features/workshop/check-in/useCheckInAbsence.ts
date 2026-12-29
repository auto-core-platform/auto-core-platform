import { useState } from 'react'
import type { CheckInAbsenceReason, WorkshopCheckIn } from '@/api/workshop-check-in'

/** "Customer not present" on the review step; a completed record shows what was stored. */
export function useCheckInAbsence(record: WorkshopCheckIn | null | undefined) {
  const [chosen, setChosen] = useState(false)
  const [chosenReason, setChosenReason] = useState<CheckInAbsenceReason | null>(null)
  const completed = record?.status === 'COMPLETED'
  const absent = completed ? Boolean(record.customer_absent_reason) : chosen
  const reason = completed ? (record.customer_absent_reason ?? null) : chosenReason
  return { absent, reason, setAbsent: setChosen, setReason: setChosenReason }
}

export type CheckInAbsence = ReturnType<typeof useCheckInAbsence>
