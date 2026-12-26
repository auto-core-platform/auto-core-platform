import { useState } from 'react'
import { bringPayload, EMPTY_BRING_FIELDS } from './bring-fields'

/** What the adviser types about a new booking besides slot and vehicle: the reported issue and the bring time. */
export function useNewBookingInputs() {
  const [reportedIssue, setReportedIssue] = useState('')
  const [bring, setBring] = useState(EMPTY_BRING_FIELDS)
  return {
    reportedIssue,
    setReportedIssue,
    bringProps: { value: bring, onChange: setBring },
    bringPayload: bringPayload(bring),
    reset: () => {
      setReportedIssue('')
      setBring(EMPTY_BRING_FIELDS)
    },
  }
}
