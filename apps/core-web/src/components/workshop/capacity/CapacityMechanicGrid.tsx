import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableRow } from '@/components/ui/table'
import { CapacityMechanicCell } from './CapacityMechanicCell'
import { CapacityUnassignedCell } from './CapacityUnassignedCell'
import { CapacityGridHeader } from './CapacityGridHeader'

const ROW_HEAD_CLASS =
  'sticky left-0 z-10 h-auto border-b border-border bg-card px-3 py-3 align-top font-medium text-foreground'

/** Mechanics as rows: booked / available hours per day, absence as grey cell, orders without mechanic last. */
export function CapacityMechanicGrid({ week }: { week: WorkshopCapacityWeek }) {
  const { t } = useTranslation('workshop')
  const hasUnassigned = week.unassignedMechanic.some((cell) => cell.orders.length > 0)

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <Table fixed className="min-w-[980px] border-separate border-spacing-0" data-testid="capacity-mechanic-grid">
        <TableCaption className="sr-only">{t('capacity.weekGrid.captionMechanic')}</TableCaption>
        <CapacityGridHeader week={week} firstColumn={t('capacity.weekGrid.mechanic')} view="mechanic" />
        <TableBody>
          {week.mechanics.map((mechanic) => (
            <TableRow key={mechanic.id} className="border-0 hover:bg-transparent">
              <TableHead scope="row" className={ROW_HEAD_CLASS}>
                {mechanic.name}
              </TableHead>
              {mechanic.days.map((cell) => (
                <TableCell
                  key={cell.date}
                  aria-label={`${mechanic.name}, ${formatDateLabel(cell.date, week.timezone)}`}
                  className="border-b border-border p-1 align-top"
                >
                  <CapacityMechanicCell cell={cell} timezone={week.timezone} />
                </TableCell>
              ))}
            </TableRow>
          ))}
          {hasUnassigned ? (
            <TableRow className="border-0 hover:bg-transparent" data-testid="capacity-no-mechanic-row">
              <TableHead scope="row" className={ROW_HEAD_CLASS}>
                {t('capacity.weekGrid.unassignedMechanic')}
              </TableHead>
              {week.unassignedMechanic.map((cell) => (
                <TableCell
                  key={cell.date}
                  aria-label={`${t('capacity.weekGrid.unassignedMechanic')}, ${formatDateLabel(cell.date, week.timezone)}`}
                  className="border-b border-border p-1 align-top"
                >
                  <CapacityUnassignedCell cell={cell} timezone={week.timezone} />
                </TableCell>
              ))}
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
    </div>
  )
}
