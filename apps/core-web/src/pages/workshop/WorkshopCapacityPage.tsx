import * as React from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useAuthSession } from '@/api/auth-session'
import { useWorkshopCapacityWeek } from '@/api/workshop'
import { useMySites, useSetActiveSite } from '@/api/sites'
import { MissingHolidaysHint } from '@/components/hr/MissingHolidaysHint'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { BoardViewToggle, type BoardViewMode } from '@/components/workshop/BoardViewToggle'
import { CapacityWeekContent } from '@/components/workshop/capacity/CapacityWeekContent'
import { addLocalDays, formatDateLabel } from '@/features/workshop/planner/planner-time'

function CapacityOverbookedInfoPopover() {
  const { t } = useTranslation('workshop')
  return (
    <InfoHint label={t('capacity.page.overbookedHint')} data-testid="capacity-overbooked-info" align="end">
        {t('capacity.page.overbookedHint')}
      </InfoHint>
  )
}

/** `?view=mechanic` selects the mechanic grid; the bay grid is the default and keeps the URL clean. */
function useCapacityView(): [BoardViewMode, (view: BoardViewMode) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const view: BoardViewMode = searchParams.get('view') === 'mechanic' ? 'mechanic' : 'bay'
  const setView = (next: BoardViewMode) =>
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
  const [anchorWeek, setAnchorWeek] = React.useState<string | undefined>(undefined)
  const capacity = useWorkshopCapacityWeek(anchorWeek)
  const session = useAuthSession()
  const sites = useMySites()
  const switchSite = useSetActiveSite()

  const week = capacity.data
  const shownWeekStart = anchorWeek ?? week?.weekStart
  const siteList = sites.data ?? []
  const activeSiteId = session.data?.activeSiteId ?? null
  const activeSite = siteList.find((site) => site.id === activeSiteId)

  const shiftWeek = (days: number) => {
    if (shownWeekStart) setAnchorWeek(addLocalDays(shownWeekStart, days))
  }

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={t('capacity.page.title')}
        actions={
          siteList.length > 1 ? (
            <Select
              value={activeSiteId ?? undefined}
              onValueChange={(siteId) => switchSite.mutate(siteId)}
              disabled={switchSite.isPending}
            >
              <SelectTrigger aria-label={t('capacity.page.switchSite')} className="w-56 max-md:min-h-11">
                <SelectValue placeholder={t('capacity.page.selectSite')} />
              </SelectTrigger>
              <SelectContent>
                {siteList.map((site) => (
                  <SelectItem key={site.id} value={site.id}>
                    {site.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : activeSite ? (
            <p className="text-sm font-medium text-foreground">{activeSite.name}</p>
          ) : null
        }
      />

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
        <div className="flex flex-wrap items-center gap-2">
          <BoardViewToggle value={view} onChange={setView} />
          <CapacityOverbookedInfoPopover />
        </div>
      </div>

      <CapacityHolidaysHint weekStart={shownWeekStart} />

      {capacity.isError && !week ? (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-6 text-sm text-destructive">
          <p>{t('capacity.page.loadError')}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => capacity.refetch()}>
            {t('capacity.page.tryAgain')}
          </Button>
        </div>
      ) : !week ? (
        <Skeleton className="h-96 w-full rounded-xl" />
      ) : (
        <CapacityWeekContent week={week} view={view} isBusy={capacity.isPlaceholderData} />
      )}
    </div>
  )
}
