import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TyreSet } from '@/api/tyre-storage'
import { otherSeasonWheels } from '@/features/tyre-report/wheel-season'
import { axleSpecLine } from './tyre-axle-spec'
import { seasonLabelKey } from './tyre-einlagern-model'

/** Under the title of a set: what differs between the axles, and wheels of another season than the set. */
export function TyreSetSpecNotices({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation('inventory')
  const spec = axleSpecLine(tyreSet, t)
  const wheels = otherSeasonWheels(tyreSet.latestMeasurement?.wheels, tyreSet.season)
    .map((wheel) => `${t(`tyreStorage.printTag.position.${wheel.position as 'FL' | 'FR' | 'RL' | 'RR'}`)}: ${t(seasonLabelKey(wheel.season))}`)
    .join(' · ')
  return (
    <>
      {spec ? <p className="break-words text-sm font-medium" data-testid="tyre-set-axle-spec">{spec}</p> : null}
      {wheels ? (
        <p className="mt-1 flex items-start gap-1.5 text-sm font-medium text-destructive" data-testid="tyre-set-season-mismatch">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {t('tyreStorage.detail.seasonMismatch', { wheels })}
        </p>
      ) : null}
    </>
  )
}
