import { useState } from 'react'

import {
  fromLoanerTimeInput,
  loanerTimeIssue,
  loanerTimeNeedsReason,
  toLoanerTimeInput,
  type LoanerTimeReason,
} from './loaner-actual-time'

type Options = {
  /** The stored time of a correction; without it the field starts with now. */
  initial?: string | null
  notBefore?: string | null
  /** A correction has its own reason field. */
  withReason?: boolean
}

/** A "time" field that sends nothing until the user changes it. */
export function useLoanerActualTime({ initial, notBefore, withReason = true }: Options = {}) {
  const [openedAt] = useState(() => Date.now())
  const [entered, setEntered] = useState<string | null>(null)
  const [reason, setReason] = useState<LoanerTimeReason | ''>('')
  const [showReasonError, setShowReasonError] = useState(false)
  // The time of the last entry; the API checks again when it saves.
  const [now, setNow] = useState(openedAt)
  const iso = entered === null ? null : fromLoanerTimeInput(entered)
  const issue = entered === null ? null : loanerTimeIssue(iso, now, notBefore)
  const needsReason = withReason && iso !== null && !issue && loanerTimeNeedsReason(iso, now)

  return {
    value: entered ?? toLoanerTimeInput(initial ?? openedAt),
    setValue: (next: string) => {
      setShowReasonError(false)
      setNow(Date.now())
      setEntered(next)
    },
    reason,
    setReason,
    issue,
    needsReason,
    reasonMissing: showReasonError && needsReason && !reason,
    dirty: entered !== null,
    /** The instant to save, or undefined while untouched or unusable. */
    iso: issue ? undefined : (iso ?? undefined),
    timeReason: needsReason ? reason || undefined : undefined,
    validate: () => {
      setShowReasonError(true)
      return !issue && !(needsReason && !reason)
    },
  }
}

export type LoanerActualTime = ReturnType<typeof useLoanerActualTime>
