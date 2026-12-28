import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useWorkshopCapacityWeek } from '@/api/workshop'
import { MissingHolidaysHint } from '@/components/hr/MissingHolidaysHint'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { CapacityPlanSwitchProvider } from '@/components/workshop/capacity/CapacityPlanSwitchProvider'
import { CapacityRescheduleNoticeProvider } from '@/components/workshop/capacity/CapacityRescheduleNoticeProvider'
import { CapacitySiteNote, CapacitySiteSelect } from '@/components/workshop/capacity/CapacitySiteSelect'
import { useCapacitySiteView } from '@/features/workshop/capacity/use-capacity-site-view'
import { Skeleton } from '@/components/ui/skeleton'
import { BoardViewToggle } from '@/components/workshop/BoardViewToggle'
import { CapacityWeekContent, type CapacityView } from '@/components/workshop/capacity/CapacityWeekContent'
import { CapacityWeekToolbar } from '@/components/workshop/capacity/CapacityWeekToolbar'
import { useCapacityWeekParam } from '@/features/workshop/capacity-week-param'
import { addLocalDays } from '@/features/workshop/planner/planner-time'

function CapacityOverbookedInfoPopover() {
  const { t } = useTranslation('workshop')
  return (
    <InfoHint label={t('capacity.page.overbookedHint')} data-testid="capacity-overbooked-info" align="end">
        {t('capacity.page.overbookedHint')}
      </InfoHint>
  )
}

const CAPACITY_VIEWS = ['bay', 'mechanic'] as const

/** `?view=mechanic` selects the mechanic grid; the bay grid is the default and keeps the URL clean. */
function useCapacityView(): [CapacityView, (view: CapacityView) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const view: CapacityView = searchParams.get('view') === 'mechanic' ? 'mechanic' : 'bay'
  const setView = (next: CapacityView) =>
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous)
        if (next === 'mechanic') params.set('view', 'mechanic')
        else params.delete('view')
        return params
      },
      { replace: true },
    )
  return [view, setView]
}

function CapacityHolidaysHint({ weekStart }: { weekStart: string | undefined }) {
  if (!weekStart) return null
  return <MissingHolidaysHint variant="openDays" startOn={weekStart} endOn={addLocalDays(weekStart, 6)} />
}

export default function WorkshopCapacityPage() {
  const { t } = useTranslation('workshop')
  const [view, setView] = useCapacityView()
  const [anchorWeek, setAnchorWeek] = useCapacityWeekParam()
  const siteView = useCapacitySiteView()
  const capacity = useWorkshopCapacityWeek(anchorWeek, siteView.viewSite?.id)
  const week = capacity.data
  const shownWeekStart = anchorWeek ?? week?.weekStart

  return (
    <CapacityPlanSwitchProvider viewSite={siteView.viewSite}>
      <div className="space-y-6">
        <PageHeader
          className="mb-0"
          title={t('capacity.page.title')}
          actions={<CapacitySiteSelect view={siteView} />}
        />

        <CapacitySiteNote view={siteView} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <CapacityWeekToolbar shownWeekStart={shownWeekStart} week={week} onWeekChange={setAnchorWeek} />
          <div className="flex flex-wrap items-center gap-2">
            <BoardViewToggle value={view} onChange={(mode) => setView(mode === 'mechanic' ? 'mechanic' : 'bay')} modes={CAPACITY_VIEWS} />
            <CapacityOverbookedInfoPopover />
          </div>
        </div>

        {/* Holidays are checked for the active site only: no hint while another site is viewed. */}
        {siteView.viewSite ? null : <CapacityHolidaysHint weekStart={shownWeekStart} />}

        {capacity.isError && !week ? (
          <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-6 text-sm text-destructive">
            <p>{t('capacity.page.loadError')}</p>
            <Button data-action-exempt="ui-state" variant="outline" size="sm" className="mt-3" onClick={() => capacity.refetch()}>
              {t('capacity.page.tryAgain')}
            </Button>
          </div>
        ) : !week ? (
          <Skeleton className="h-96 w-full rounded-xl" />
        ) : (
          <CapacityRescheduleNoticeProvider>
            <CapacityWeekContent
              week={week}
              view={view}
              readOnly={Boolean(siteView.viewSite)}
              isPlaceholderData={capacity.isPlaceholderData}
            />
          </CapacityRescheduleNoticeProvider>
        )}
      </div>
    </CapacityPlanSwitchProvider>
  )
}
