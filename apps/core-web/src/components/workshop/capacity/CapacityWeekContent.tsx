import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import { CapacityReadOnlyContext } from '@/features/workshop/capacity/capacity-read-only'
import type { CapacityView } from '@/features/workshop/capacity/capacity-view-params'
import { CapacityMechanicGrid } from './CapacityMechanicGrid'
import { CapacityOpenOrders } from './CapacityOpenOrders'
import { CapacityWeekView } from './CapacityWeekView'
import { FreeSlotSearch } from './FreeSlotSearch'

type CapacityWeekContentProps = {
  week: WorkshopCapacityWeek
  view: CapacityView
  /** Another site than the active one is viewed: no order links, no free-slot search, no bay settings. */
  readOnly: boolean
  isPlaceholderData: boolean
}

function NoBays({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <Empty className="rounded-xl border">
      <EmptyDescription>{t('capacity.page.noBays')}</EmptyDescription>
      {readOnly ? null : (
        <EmptyContent>
          <Button variant="outline" size="sm" className="max-md:min-h-11" asChild>
            <Link to="/settings/bays">{t('capacity.page.openBaySettings')}</Link>
          </Button>
        </EmptyContent>
      )}
    </Empty>
  )
}

function NoMechanics() {
  const { t } = useTranslation('workshop')
  return (
    <Empty className="rounded-xl border" data-testid="capacity-no-mechanics">
      <EmptyDescription>{t('capacity.page.noMechanics')}</EmptyDescription>
    </Empty>
  )
}

function MechanicView({ week }: { week: WorkshopCapacityWeek }) {
  const hasRows =
    week.mechanics.length > 0 || week.unassignedMechanic.some((cell) => cell.orders.length > 0)
  return hasRows ? <CapacityMechanicGrid week={week} /> : <NoMechanics />
}

/** Free-slot search plus the week grid of the chosen view: bays (default) or mechanics. */
export function CapacityWeekContent({ week, view, readOnly, isPlaceholderData }: CapacityWeekContentProps) {
  if (view === 'bay' && week.bays.length === 0) return <NoBays readOnly={readOnly} />
  return (
    <CapacityReadOnlyContext.Provider value={readOnly}>
      {readOnly ? null : <FreeSlotSearch bays={week.bays} />}
      <div
        aria-busy={isPlaceholderData}
        className={isPlaceholderData ? 'opacity-50 transition-opacity' : undefined}
      >
        <div className="space-y-3">
          <CapacityOpenOrders week={week} />
          {view === 'bay' ? <CapacityWeekView week={week} /> : <MechanicView week={week} />}
        </div>
      </div>
    </CapacityReadOnlyContext.Provider>
  )
}
