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

/** The visit after the ended ones: its planned time, else since when the car is back; "not planned" while it is away. */
function CurrentVisitLine({ number, planned, returnedAt }: { number: number; planned: string | null; returnedAt?: string | null }) {
  const { t } = useTranslation('workshop')
  const when = planned ?? returnedAt
  return (
    <li className="break-words">
      <span className="font-medium">{t('carAway.visitNumber', { number })}</span>{' '}
      {when ? formatDateTime(when) : t('carAway.notPlanned')}
    </li>
  )
}

/** All visits of the order: the ended ones, then the next or current one as scheduled on the order. */
export function CarAwayVisitList({ visits, nextVisit }: { visits: CarAwayVisit[]; nextVisit: string | null }) {
  const { t } = useTranslation('workshop')
  if (visits.length === 0) return null
  return (
    <ol className="space-y-2 text-sm" data-testid="order-visits" aria-label={t('carAway.visits')}>
      {visits.map((visit, index) => (
        <VisitLine key={visit.id} visit={visit} number={index + 1} />
      ))}
      <CurrentVisitLine number={visits.length + 1} planned={nextVisit} returnedAt={visits.at(-1)?.returnedAt} />
    </ol>
  )
}
