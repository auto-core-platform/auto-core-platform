import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAuthSession } from '@/api/auth-session'
import { useWorkshopCapacityWeek } from '@/api/workshop'
import { useMySites, useSetActiveSite } from '@/api/sites'
import { MissingHolidaysHint } from '@/components/hr/MissingHolidaysHint'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { CapacityWeekToolbar } from '@/components/workshop/capacity/CapacityWeekToolbar'
import { CapacityWeekView } from '@/components/workshop/capacity/CapacityWeekView'
import { FreeSlotSearch } from '@/components/workshop/capacity/FreeSlotSearch'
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

function CapacityHolidaysHint({ weekStart }: { weekStart: string | undefined }) {
  if (!weekStart) return null
  return <MissingHolidaysHint variant="openDays" startOn={weekStart} endOn={addLocalDays(weekStart, 6)} />
}

export default function WorkshopCapacityPage() {
  const { t } = useTranslation('workshop')
  const [anchorWeek, setAnchorWeek] = useCapacityWeekParam()
  const capacity = useWorkshopCapacityWeek(anchorWeek)
  const session = useAuthSession()
  const sites = useMySites()
  const switchSite = useSetActiveSite()

  const week = capacity.data
  const shownWeekStart = anchorWeek ?? week?.weekStart
  const siteList = sites.data ?? []
  const activeSiteId = session.data?.activeSiteId ?? null
  const activeSite = siteList.find((site) => site.id === activeSiteId)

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
        <CapacityWeekToolbar shownWeekStart={shownWeekStart} week={week} onWeekChange={setAnchorWeek} />
        <CapacityOverbookedInfoPopover />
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
          <CapacityWeekView week={week} />
        </div>
        </>
      )}
    </div>
  )
}
