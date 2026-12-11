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

/** The inline error that names the booking a change collides with. */
export function LoanerOverlapAlert({ conflict }: { conflict: OverlapConflict }) {
  const { t } = useTranslation('workshop')
  return (
    <p role='alert' className='text-base text-destructive md:text-sm'>
      {t('loaner.bookingForm.conflict', {
        customer: conflict.customerLabel,
        from: formatDateTime(conflict.plannedFrom),
        to: formatDateTime(conflict.plannedTo),
      })}
    </p>
  )
}
