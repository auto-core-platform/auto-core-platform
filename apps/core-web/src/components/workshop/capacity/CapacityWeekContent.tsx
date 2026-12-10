import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import { CapacityWeekView } from '@/components/workshop/capacity/CapacityWeekView'
import { FreeSlotSearch } from '@/components/workshop/capacity/FreeSlotSearch'
import { CapacityReadOnlyContext } from '@/features/workshop/capacity/capacity-read-only'

type CapacityWeekContentProps = {
  week: WorkshopCapacityWeek
  /** Another site than the active one is viewed: no order links, no free-slot search, no bay settings. */
  readOnly: boolean
  isPlaceholderData: boolean
}

export function CapacityWeekContent({ week, readOnly, isPlaceholderData }: CapacityWeekContentProps) {
  const { t } = useTranslation('workshop')

  if (week.bays.length === 0) {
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

  return (
    <CapacityReadOnlyContext.Provider value={readOnly}>
      {readOnly ? null : <FreeSlotSearch bays={week.bays} />}
      <div
        aria-busy={isPlaceholderData}
        className={isPlaceholderData ? 'opacity-50 transition-opacity' : undefined}
      >
        <CapacityWeekView week={week} />
      </div>
    </CapacityReadOnlyContext.Provider>
  )
}
