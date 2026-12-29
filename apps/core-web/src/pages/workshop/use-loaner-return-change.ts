import { useTranslation } from 'react-i18next'

import { isEarlierReturn, needsLongPeriodConfirm } from './loaner-datetime'
import { useLongPeriodConfirmation } from './use-long-period-confirmation'

/** What a new return date means for a booking: earlier, or so long that it needs a confirmation. */
export function useLoanerReturnChange(booking: { plannedFrom: string; plannedTo: string }, plannedTo: string) {
  const { t } = useTranslation('workshop')
  const [confirmed, setConfirmed] = useLongPeriodConfirmation(plannedTo)
  const needsConfirm = needsLongPeriodConfirm(
    { from: booking.plannedFrom, to: plannedTo },
    { from: booking.plannedFrom, to: booking.plannedTo },
  )
  const blocked = needsConfirm && !confirmed
  const shorter = isEarlierReturn(plannedTo, booking.plannedTo)
  return {
    /** An earlier return is named as such, not as an extension. */
    texts: shorter
      ? ({ title: 'loaner.extendDialog.shortenTitle', button: 'loaner.extendDialog.shorten', done: 'loaner.toast.returnMovedEarlier' } as const)
      : ({ title: 'loaner.extendDialog.title', button: 'loaner.extend', done: 'loaner.toast.extendSuccess' } as const),
    needsConfirm,
    confirmed,
    setConfirmed,
    blocked,
    blockedReason: blocked ? t('loaner.longPeriod.required') : null,
    payload: { confirmLongPeriod: needsConfirm || undefined },
  }
}
