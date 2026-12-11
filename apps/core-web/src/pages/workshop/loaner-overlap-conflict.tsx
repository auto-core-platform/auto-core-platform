import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { getErrorBody } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

export type OverlapConflict = { customerLabel: string; plannedFrom: string; plannedTo: string }

/** The overlapping booking an API 409 names, or null for any other error. */
export function readOverlapConflict(error: unknown): OverlapConflict | null {
  const conflict = getErrorBody(error)?.conflict as Partial<OverlapConflict> | undefined
  if (!conflict?.plannedFrom || !conflict.plannedTo) return null
  return { customerLabel: conflict.customerLabel ?? '', plannedFrom: conflict.plannedFrom, plannedTo: conflict.plannedTo }
}

/** The booked period a reservation update 409 carries (no customer: the API only reports the period there). */
export type BookedPeriod = { bookedFrom: string; bookedTo: string }

export function readBookedPeriod(error: unknown): BookedPeriod | null {
  const body = getErrorBody(error) as Partial<BookedPeriod> | undefined
  if (!body?.bookedFrom || !body.bookedTo) return null
  return { bookedFrom: body.bookedFrom, bookedTo: body.bookedTo }
}

/** The inline error that names the booking a change collides with, or at least its period. */
export function LoanerOverlapAlert({ conflict }: { conflict: OverlapConflict | BookedPeriod }) {
  const { t } = useTranslation('workshop')
  const ref = useRef<HTMLParagraphElement>(null)
  // The dialog body scrolls under a pinned footer: bring the message into view so a failed save is not silent.
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [conflict])
  return (
    <p ref={ref} role='alert' className='text-base text-destructive md:text-sm'>
      {'bookedFrom' in conflict
        ? t('loaner.bookingForm.conflictPeriod', { from: conflict.bookedFrom, to: conflict.bookedTo })
        : t('loaner.bookingForm.conflict', {
            customer: conflict.customerLabel,
            from: formatDateTime(conflict.plannedFrom),
            to: formatDateTime(conflict.plannedTo),
          })}
    </p>
  )
}
