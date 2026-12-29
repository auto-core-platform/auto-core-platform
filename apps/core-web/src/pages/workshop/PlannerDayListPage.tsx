import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { Button } from '@/components/ui/button'
import { PlannerDayListSheet } from '@/components/workshop/planner/PlannerDayListSheet'
import { PlannerLoadError } from '@/components/workshop/planner/PlannerLoadError'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { buildAwayDays } from '@/features/workshop/planner/planner-away'
import { buildPlannerDayList, sortPlannerDayList, type PlannerDayListSort } from '@/features/workshop/planner/planner-day-list'
import { createPlannerDayListPrintAction } from '@/features/workshop/planner/planner-day-list-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useWorkshopPlannerQuery } from './hooks/useWorkshopPlannerQuery'

const SHEET_ID = 'planner-day-list'

/** A4 landscape; in print only the sheet exists, so a long list flows over several pages. */
const DAY_LIST_PRINT_CSS = `
@page { size: A4 landscape; margin: 10mm; }
@media print {
  html, body { height: auto !important; overflow: visible !important; }
  body > *:not(#${SHEET_ID}) { display: none !important; }
  #${SHEET_ID}, #${SHEET_ID} * { visibility: visible; }
  #${SHEET_ID} { position: static; overflow: visible; padding: 0; background: Canvas; color: CanvasText; }
  #${SHEET_ID} tr { break-inside: avoid; }
}
`

const SORTS: { value: PlannerDayListSort; labelKey: 'planner.dayList.sortTime' | 'planner.dayList.sortMechanic' }[] = [
  { value: 'time', labelKey: 'planner.dayList.sortTime' },
  { value: 'mechanic', labelKey: 'planner.dayList.sortMechanic' },
]

function DayListToolbar({ date, sort, onSort, printable }: {
  date: string
  sort: PlannerDayListSort
  onSort: (sort: PlannerDayListSort) => void
  printable: boolean
}) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const printAction = useMemo(() => createPlannerDayListPrintAction(t('planner.dayList.print')), [t])
  const backParams = new URLSearchParams({ date, view: 'day' })
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
      <Button variant="outline" className="min-h-11" asChild>
        <Link to={`${APP_ROUTE_PATHS.workshopPlanner}?${backParams.toString()}`}>{t('planner.dayList.back')}</Link>
      </Button>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('planner.dayList.sortLabel')}>
        {SORTS.map((option) => (
          <Button
            key={option.value}
            type="button"
            variant={sort === option.value ? 'secondary' : 'outline'}
            className="min-h-11"
            aria-pressed={sort === option.value}
            data-action-exempt="ui-state"
            onClick={() => onSort(option.value)}
          >
            {t(option.labelKey)}
          </Button>
        ))}
      </div>
      {printable ? (
        <RegistryActionButton action={printAction} record={{}} runContext={{}} access={access} className="min-h-11" />
      ) : null}
    </div>
  )
}

function useSiteName(): string | undefined {
  const activeSiteId = useAuthSession().data?.activeSiteId
  return useMySites().data?.find((site) => site.id === activeSiteId)?.name
}

type DayListQuery = ReturnType<typeof useWorkshopPlannerQuery>

function DayListContent({ query, sort }: { query: DayListQuery; sort: PlannerDayListSort }) {
  const { t } = useTranslation('workshop')
  const siteName = useSiteName()
  const { anchorDate: date, plannerTimezone: timezone, bookings, unassignedOrders, bays } = query

  if (query.isLoading) return <p className="text-muted-foreground">{t('planner.dayList.loading')}</p>
  if (query.hasLoadError) return <PlannerLoadError onRetry={query.retryLoad} />

  const rows = buildPlannerDayList({ date, timezone, bookings, unassignedOrders, bays })
  return (
    <PlannerDayListSheet
      rows={sortPlannerDayList(rows, sort)}
      date={date}
      timezone={timezone}
      siteName={siteName}
      awayDay={buildAwayDays([date], query.employeesAway)[0]}
      truncated={query.unassignedTotal > unassignedOrders.length}
    />
  )
}

/** "Tagesliste drucken" (AUT-4145): every appointment of one day as a table on paper. */
export default function PlannerDayListPage() {
  const [params, setParams] = useSearchParams()
  const query = useWorkshopPlannerQuery('day')
  const sort: PlannerDayListSort = params.get('sort') === 'mechanic' ? 'mechanic' : 'time'
  const setSort = (next: PlannerDayListSort) =>
    setParams(
      (current) => {
        const updated = new URLSearchParams(current)
        updated.set('sort', next)
        return updated
      },
      { replace: true },
    )

  // Portal to <body>: print drops every other child of the body, and with it the app shell.
  return createPortal(
    <>
      <style>{DAY_LIST_PRINT_CSS}</style>
      <div id={SHEET_ID} className="fixed inset-0 z-50 space-y-4 overflow-auto bg-background p-4 text-foreground md:p-8">
        <DayListToolbar date={query.anchorDate} sort={sort} onSort={setSort} printable={!query.isLoading && !query.hasLoadError} />
        <DayListContent query={query} sort={sort} />
      </div>
    </>,
    document.body,
  )
}
