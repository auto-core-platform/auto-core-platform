import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import { CapacityMechanicGrid } from './CapacityMechanicGrid'
import { CapacityWeekView } from './CapacityWeekView'
import { FreeSlotSearch } from './FreeSlotSearch'

type CapacityWeekContentProps = {
  week: WorkshopCapacityWeek
  view: BoardViewMode
  /** Another week is loading: keep the shown one, dimmed. */
  isBusy: boolean
}

function NoBays() {
  const { t } = useTranslation('workshop')
  return (
    <Empty className="rounded-xl border">
      <EmptyDescription>{t('capacity.page.noBays')}</EmptyDescription>
      <EmptyContent>
        <Button variant="outline" size="sm" className="max-md:min-h-11" asChild>
          <Link to="/settings/bays">{t('capacity.page.openBaySettings')}</Link>
        </Button>
      </EmptyContent>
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
export function CapacityWeekContent({ week, view, isBusy }: CapacityWeekContentProps) {
  if (view === 'bay' && week.bays.length === 0) return <NoBays />
  return (
    <>
      <FreeSlotSearch bays={week.bays} />
      <div aria-busy={isBusy} className={isBusy ? 'opacity-50 transition-opacity' : undefined}>
        {view === 'bay' ? <CapacityWeekView week={week} /> : <MechanicView week={week} />}
      </div>
    </>
  )
}
