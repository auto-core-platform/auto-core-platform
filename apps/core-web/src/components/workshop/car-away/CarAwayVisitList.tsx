import { useTranslation } from 'react-i18next'
import type { CarAwayVisit } from '@/api/workshop'
import { formatDateTime } from '@/lib/format'

function VisitLine({ visit, number }: { visit: CarAwayVisit; number: number }) {
  const { t } = useTranslation('workshop')
  const planned = visit.plannedStartAt ? formatDateTime(visit.plannedStartAt) : null
  return (
    <li className="break-words">
      <span className="font-medium">{t('carAway.visitNumber', { number })}</span>{' '}
      {[planned, visit.bayName, visit.mechanicName].filter(Boolean).join(' · ')}
      <span className="block text-muted-foreground">
        {t('carAway.leftLine', { when: formatDateTime(visit.leftAt), who: visit.takenBy, km: visit.leftOdometer })}
        {' · '}
        {t(`carAway.reasons.${visit.reason}`)}
        {visit.drivable ? '' : ` · ${t('carAway.notDrivable')}`}
      </span>
      {visit.returnedAt ? (
        <span className="block text-muted-foreground">
          {t('carAway.backLine', { when: formatDateTime(visit.returnedAt), km: visit.returnedOdometer })}
          {visit.newDamageNote ? ` · ${visit.newDamageNote}` : ''}
        </span>
      ) : null}
    </li>
  )
}

/** All visits of the order: the ended ones, then the next one as planned on the order. */
export function CarAwayVisitList({ visits, nextVisit }: { visits: CarAwayVisit[]; nextVisit: string | null }) {
  const { t } = useTranslation('workshop')
  if (visits.length === 0) return null
  return (
    <ol className="space-y-2 text-sm" data-testid="order-visits" aria-label={t('carAway.visits')}>
      {visits.map((visit, index) => (
        <VisitLine key={visit.id} visit={visit} number={index + 1} />
      ))}
      <li className="break-words">
        <span className="font-medium">{t('carAway.visitNumber', { number: visits.length + 1 })}</span>{' '}
        {nextVisit ? formatDateTime(nextVisit) : t('carAway.notPlanned')}
      </li>
    </ol>
  )
}
