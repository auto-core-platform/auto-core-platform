import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkshopCheckIn, useWorkshopCheckInInspection } from '@/api/workshop-check-in'
import { withChecklistAnswers } from './check-in-checklist'
import { CheckInChecklistContext } from './useCheckInChecklistSync'

/** Read-only recap of the Annahme-Check: a count plus only deviations and notes, never the full list again. */
export function CheckInChecklistSummary({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const checkInQuery = useWorkshopCheckIn(orderId)
  const inspectionQuery = useWorkshopCheckInInspection(
    orderId,
    Boolean(checkInQuery.data?.inspection_id),
  )
  const answers = useContext(CheckInChecklistContext)?.answers
  const items = withChecklistAnswers(inspectionQuery.data?.items ?? [], answers ?? {})
  if (items.length === 0) return null

  const ok = items.filter((item) => item.passed === true).length
  // Deviations plus every noted item: the notes are printed in the signed PDF.
  const listed = items.filter((item) => item.passed === false || item.notes)
  const unchecked = items.filter((item) => item.passed === null).length

  return (
    <section
      aria-label={t('checkIn.inspection.summary.aria')}
      className="space-y-2"
      data-testid="check-in-checklist-summary"
    >
      <h3 className="text-base font-semibold">{t('checkIn.inspection.sectionLabel')}</h3>
      <p className="text-sm" data-testid="check-in-checklist-summary-count">
        {t('checkIn.inspection.summary.okCount', { ok, total: items.length })}
        {unchecked > 0 && ` · ${t('checkIn.inspection.summary.unchecked', { count: unchecked })}`}
      </p>
      {listed.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="check-in-checklist-summary-defects">
          {listed.map((item) => (
            <li key={item.id} className={item.passed === false ? 'text-destructive' : undefined}>
              {item.label_snapshot}
              {item.notes ? ` — ${item.notes}` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
