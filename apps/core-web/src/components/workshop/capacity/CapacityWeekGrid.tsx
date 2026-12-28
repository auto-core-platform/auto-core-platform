import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableRow } from '@/components/ui/table'
import { CapacityCell } from './CapacityCell'
import { CapacityGridHeader } from './CapacityGridHeader'
import { CapacityUnassignedCell } from './CapacityUnassignedCell'
import { bayKindLabel, plannerBayLabel, useBayKindLabels } from '@/features/workshop/planner/planner-bay-label'
import { useCapacityCellActions } from './use-capacity-cell-actions'
import { CapacityTotalsRow } from './CapacityTotalsRow'

type CapacityWeekGridProps = {
  week: WorkshopCapacityWeek
}

export function CapacityWeekGrid({ week }: CapacityWeekGridProps) {
  const { t } = useTranslation('workshop')
  const bayKindLabels = useBayKindLabels()
  const cellActions = useCapacityCellActions(week)
  const hasUnassigned = week.unassigned.some((cell) => cell.orders.length > 0)

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <Table fixed className="min-w-[980px] border-separate border-spacing-0">
        <TableCaption className="sr-only">{t('capacity.weekGrid.caption')}</TableCaption>
        <CapacityGridHeader week={week} firstColumn={t('capacity.weekGrid.bay')} view="bay" />
        <TableBody>
          {hasUnassigned ? (
            <TableRow className="border-0 hover:bg-transparent" data-testid="capacity-unassigned-row">
              <TableHead
                scope="row"
                className="sticky left-0 z-10 h-auto border-b border-border bg-card px-3 py-3 align-top font-medium text-foreground"
              >
                {t('capacity.weekGrid.unassigned')}
              </TableHead>
              {week.unassigned.map((cell) => (
                <TableCell
                  key={cell.date}
                  aria-label={`${t('capacity.weekGrid.unassigned')}, ${formatDateLabel(cell.date, week.timezone)}`}
                  className="border-b border-border p-1 align-top"
                >
                  <CapacityUnassignedCell cell={cell} timezone={week.timezone} />
                </TableCell>
              ))}
            </TableRow>
          ) : null}
          {week.bays.map((bay) => {
            const bayLabel = plannerBayLabel(bay, t('capacity.weekGrid.inactiveBay'), bayKindLabel(bay, bayKindLabels))
            return (
            <TableRow key={bay.id} className="border-0 hover:bg-transparent">
              <TableHead
                scope="row"
                className="sticky left-0 z-10 h-auto border-b border-border bg-card px-3 py-3 align-top font-medium text-foreground"
              >
                {bayLabel}
              </TableHead>
              {bay.days.map((cell) => (
                <TableCell
                  key={cell.date}
                  aria-label={`${bayLabel}, ${formatDateLabel(cell.date, week.timezone)}`}
                  className="border-b border-border p-1 align-top"
                >
                  <CapacityCell
                    cell={cell}
                    bayName={bay.name}
                    timezone={week.timezone}
                    inactive={bay.isActive === false}
                    isPast={cell.date < week.today}
                    {...cellActions(bay, cell)}
                  />
                </TableCell>
              ))}
            </TableRow>
            )
          })}
        </TableBody>
        <CapacityTotalsRow week={week} />
      </Table>
    </div>
  )
}
