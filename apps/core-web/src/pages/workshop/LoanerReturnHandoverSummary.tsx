import { useTranslation } from 'react-i18next'
import type { LoanerBooking, LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import { formatOdometerKm } from '@/lib/format'
import type { LoanerReturnDiff } from './loaner-return-summary'

type Props = {
  booking: LoanerBooking
  preview?: LoanerReturnCostPreview
  diff: LoanerReturnDiff
}

/** Hand-over values next to the return form, plus live differences before saving. */
export function LoanerReturnHandoverSummary({ booking, preview, diff }: Props) {
  const { t } = useTranslation('workshop')
  const damageOut = booking.damageNotesOut?.trim() || t('loaner.handoverSummary.noDamage')
  const lateDays = preview?.lateDays ?? 0
  const hasDiff = diff.drivenKm != null || lateDays > 0
  return (
    <section className='space-y-2 rounded-md border border-border bg-muted/40 p-3 text-sm' data-testid='loaner-handover-summary'>
      <h3 className='font-semibold'>{t('loaner.handoverSummary.title')}</h3>
      <p>
        {t('loaner.handoverSummary.values', {
          km: formatOdometerKm(booking.odometerOut),
          fuel: booking.fuelOut ?? '–',
          damage: damageOut,
        })}
      </p>
      {hasDiff ? (
        <ul className='space-y-1 tabular-nums' data-testid='loaner-return-diff'>
          {diff.drivenKm != null ? (
            <li>
              {t('loaner.handoverSummary.driven')}: {formatOdometerKm(diff.drivenKm)}
            </li>
          ) : null}
          {lateDays > 0 ? (
            <li>
              {t('loaner.handoverSummary.late')}: {t('loaner.handoverSummary.lateValue', { count: lateDays })}
            </li>
          ) : null}
        </ul>
      ) : null}
      {diff.fuelLessBy != null ? (
        <p role='status' className='font-medium text-warning'>
          {t('loaner.handoverSummary.fuelLess', { diff: diff.fuelLessBy })}
        </p>
      ) : null}
      {diff.newDamage ? (
        <p role='status' className='font-medium text-warning'>
          {t('loaner.handoverSummary.newDamage')}
        </p>
      ) : null}
    </section>
  )
}
