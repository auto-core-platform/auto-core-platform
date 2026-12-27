import { useId, useState } from 'react'
import { todayInputValue } from '@/lib/date-utils'
import { externalReceiptIssues } from './payment-checks'

/** Receipt number and date of an external cash register, with their field errors (AUT-3327). */
export function useExternalReceiptFields(needed: boolean) {
  const [number, setNumber] = useState('')
  const [date, setDate] = useState(() => todayInputValue())
  const [attempted, setAttempted] = useState(false)
  const ids = { number: useId(), date: useId() }
  const issues = externalReceiptIssues(number, date, todayInputValue())
  const complete = !needed || (!issues.number && !issues.date)

  return {
    number,
    setNumber,
    date,
    setDate,
    ids,
    complete,
    // A future date is named at once; a missing value only after a try to record.
    numberIssue: attempted ? issues.number : null,
    dateIssue: attempted || issues.date === 'SETTLEMENT_RECEIPT_DATE_IN_FUTURE' ? issues.date : null,
    /** True when both may be sent; otherwise the fields are marked and the first one gets the focus. */
    check: () => {
      if (complete) return true
      setAttempted(true)
      document.getElementById(issues.number ? ids.number : ids.date)?.focus()
      return false
    },
    /** The next part payment needs its own receipt number. */
    reset: () => {
      setNumber('')
      setAttempted(false)
    },
  }
}
