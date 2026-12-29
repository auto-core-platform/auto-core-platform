import { useState } from 'react'

/** The tick for a long loan counts for the period it was given for; another date asks again. */
export function useLongPeriodConfirmation(period: string): [boolean, (confirmed: boolean) => void] {
  const [confirmedPeriod, setConfirmedPeriod] = useState<string | null>(null)
  return [confirmedPeriod === period, (confirmed) => setConfirmedPeriod(confirmed ? period : null)]
}
