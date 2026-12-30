import { useState } from 'react'
import { usePlannerPickup } from '@/features/workshop/planner/usePlannerPickup'
import { bringPayload, EMPTY_BRING_FIELDS } from './bring-fields'

/** What the adviser types about a new booking besides slot and vehicle: reported issue, bring time and pickup. */
export function useNewBookingInputs(timezone: string, pickupVisible: boolean) {
  const pickup = usePlannerPickup(timezone, pickupVisible)
  const [reportedIssue, setReportedIssue] = useState('')
  const [bring, setBring] = useState(EMPTY_BRING_FIELDS)
  return {
    reportedIssue,
    setReportedIssue,
    bringProps: { value: bring, onChange: setBring },
    pickup,
    payload: { ...bringPayload(bring), ...pickup.payload },
    reset: () => {
      setReportedIssue('')
      setBring(EMPTY_BRING_FIELDS)
      pickup.reset()
    },
  }
}
