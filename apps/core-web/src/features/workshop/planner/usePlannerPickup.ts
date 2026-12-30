import { useState } from 'react'
import type { PlannerSubmitReason } from '@/features/workshop/planner/usePlannerSlotChecks'
import { fromLocal, splitLocal } from '@/lib/site-local-time'

/**
 * The optional promised pickup of a new planner appointment (AUT-4130), typed on the site clock. A half-typed date or
 * time blocks saving, so it is never dropped silently.
 */
export function usePlannerPickup(timezone: string, visible: boolean) {
  /** `YYYY-MM-DDTHH:mm` on the site clock, or empty. */
  const [value, setValue] = useState('')
  const [textInvalid, setTextInvalid] = useState(false)
  const [timePending, setTimePending] = useState(false)
  const [date, time] = value.split('T')
  const iso = visible && date && time ? fromLocal(date, time, timezone) : ''
  const blocked = visible && (textInvalid || timePending)

  return {
    visible,
    value,
    setValue,
    setTextInvalid,
    setTimePending,
    iso,
    /** Non-empty once something was typed, so closing the sheet asks first. */
    typed: value || (blocked ? 'incomplete' : ''),
    payload: iso ? { pickupPromisedAt: iso } : {},
    /** The sheet's other reason to block saving comes first; else a half-typed pickup blocks. */
    gate: (other: PlannerSubmitReason | null): PlannerSubmitReason | null => other ?? (blocked ? 'pickup' : null),
    /** The end of the appointment as a field value, or empty without an end. */
    suggestionFor: (endIso: string) => {
      const [endDate, endTime] = splitLocal(endIso, timezone)
      return endDate ? `${endDate}T${endTime}` : ''
    },
    reset: () => {
      setValue('')
      setTextInvalid(false)
      setTimePending(false)
    },
  }
}

export type PlannerPickup = ReturnType<typeof usePlannerPickup>
