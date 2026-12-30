import { useTranslation } from 'react-i18next'
import type { TyreSet } from '@/api/tyre-storage'
import { formatOdometerKm } from '@/lib/format'

type TyreSetEvent = NonNullable<TyreSet['events']>[number]

function usePlaceText({ eventType, fromPlace, toPlace }: TyreSetEvent): string | null {
  const { t } = useTranslation('inventory')
  if (fromPlace && toPlace) return t('tyreStorage.detail.eventFromTo', { from: fromPlace, to: toPlace })
  if (fromPlace) return t('tyreStorage.detail.eventFrom', { from: fromPlace })
  if (!toPlace) return null
  // An inspection does not move the set: its place is where it was looked at.
  return eventType === 'INSPECTED'
    ? t('tyreStorage.detail.eventAt', { place: toPlace })
    : t('tyreStorage.detail.eventTo', { to: toPlace })
}

/** AUT-4176: one line per event with place, person and km; parts that were not recorded are left out. */
export function TyreSetEventLine({ event }: { event: TyreSetEvent }) {
  const parts = [
    usePlaceText(event),
    event.actorName,
    event.odometer == null ? null : formatOdometerKm(event.odometer),
  ].filter(Boolean)
  if (parts.length === 0) return null
  return (
    <p className="mt-2 break-words" data-testid="tyre-set-event-line">
      {parts.join(', ')}
    </p>
  )
}
