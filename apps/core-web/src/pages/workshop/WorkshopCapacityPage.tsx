import * as React from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useWorkshopCapacityWeek } from '@/api/workshop'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import { CapacitySiteNote, CapacitySiteSelect } from '@/components/workshop/capacity/CapacitySiteSelect'
import { useCapacitySiteView } from '@/features/workshop/capacity/use-capacity-site-view'
import { Skeleton } from '@/components/ui/skeleton'
import { CapacityWeekGrid } from '@/components/workshop/capacity/CapacityWeekGrid'
import { FreeSlotSearch } from '@/components/workshop/capacity/FreeSlotSearch'
import { addLocalDays, formatDateLabel } from '@/features/workshop/planner/planner-time'

function CapacityOverbookedInfoPopover() {
  const { t } = useTranslation('workshop')
  return (
    <InfoHint label={t('capacity.page.overbookedHint')} data-testid="capacity-overbooked-info" align="end">
        {t('capacity.page.overbookedHint')}
      </InfoHint>
  )
}

export default function WorkshopCapacityPage() {
  const { t } = useTranslation('workshop')
  const [anchorWeek, setAnchorWeek] = React.useState<string | undefined>(undefined)
  const siteView = useCapacitySiteView()
  const capacity = useWorkshopCapacityWeek(anchorWeek, siteView.viewSite?.id)
  const week = capacity.data
  const shownWeekStart = anchorWeek ?? week?.weekStart

  const shiftWeek = (days: number) => {
    if (shownWeekStart) setAnchorWeek(addLocalDays(shownWeekStart, days))
  }

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={t('capacity.page.title')}
        actions={<CapacitySiteSelect view={siteView} />}
      />

      <CapacitySiteNote view={siteView} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label={t('capacity.page.previousWeek')}
            disabled={!shownWeekStart}
            onClick={() => shiftWeek(-7)}
          >
            <ChevronLeft />
          </Button>
          <Button variant="outline" onClick={() => setAnchorWeek(undefined)}>
            {t('capacity.page.thisWeek')}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t('capacity.page.nextWeek')}
            disabled={!shownWeekStart}
            onClick={() => shiftWeek(7)}
          >
            <ChevronRight />
          </Button>
          {week ? (
            <p className="ml-2 text-sm font-medium text-foreground">
              {formatDateLabel(week.weekStart, week.timezone)} –{' '}
              {formatDateLabel(addLocalDays(week.weekStart, 6), week.timezone)}
            </p>
          ) : null}
        </div>
        <CapacityOverbookedInfoPopover />
      </div>

      {capacity.isError && !week ? (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-6 text-sm text-destructive">
          <p>{t('capacity.page.loadError')}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => capacity.refetch()}>
            {t('capacity.page.tryAgain')}
          </Button>
        </div>
      ) : !week ? (
        <Skeleton className="h-96 w-full rounded-xl" />
      ) : week.bays.length === 0 ? (
        <Empty className="rounded-xl border">
          <EmptyDescription>{t('capacity.page.noBays')}</EmptyDescription>
          <EmptyContent>
            <Button variant="outline" size="sm" className="max-md:min-h-11" asChild>
              <Link to="/settings/bays">
                {t('capacity.page.openBaySettings')}
              </Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
        <FreeSlotSearch bays={week.bays} />
        <div
          aria-busy={capacity.isPlaceholderData}
          className={capacity.isPlaceholderData ? 'opacity-50 transition-opacity' : undefined}
        >
          <CapacityWeekGrid week={week} />
        </div>
        </>
      )}
    </div>
  )
}
