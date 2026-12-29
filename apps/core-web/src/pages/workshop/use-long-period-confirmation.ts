import { useState } from 'react'

import { isLongLoanerPeriod } from './loaner-datetime'

/** The tick for a long loan counts for the period it was given for; another date asks again. */
export function useLongPeriodConfirmation(period: string): [boolean, (confirmed: boolean) => void] {
  const [confirmedPeriod, setConfirmedPeriod] = useState<string | null>(null)
  return [confirmedPeriod === period, (confirmed) => setConfirmedPeriod(confirmed ? period : null)]
}

/** A period picked in a form: whether it is long, and whether that has been confirmed. */
export function useLongLoanerPeriod(range: { from: string; to: string }) {
  const long = isLongLoanerPeriod(range.from, range.to)
  const [confirmed, setConfirmed] = useLongPeriodConfirmation(`${range.from} ${range.to}`)
  return { long, confirmed, setConfirmed, missing: long && !confirmed }
}
