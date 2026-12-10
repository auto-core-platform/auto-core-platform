import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityMechanicCell } from '@/api/workshop'
import { cn } from '@/lib/utils'
import { describeCellHours, formatHours } from '@/features/workshop/capacity/capacity-format'
import { CapacityOrderList } from './CapacityOrderList'

type CapacityMechanicCellProps = {
  cell: WorkshopCapacityMechanicCell
  timezone: string
}

function MechanicCellStatus({ cell, isAlert }: { cell: WorkshopCapacityMechanicCell; isAlert: boolean }) {
  const { t } = useTranslation('workshop')
  if (cell.absence !== null) {
    return (
      <p className="text-xs font-medium text-muted-foreground">
        {cell.orders.length > 0 ? t('capacity.cell.absenceWithOrders') : t('capacity.cell.absence.LEAVE')}
      </p>
    )
  }
  if (cell.capacityHours === 0) {
    return <p className="text-xs font-medium text-muted-foreground">{t('capacity.cell.notWorking')}</p>
  }
  return (
    <>
      <p className="text-xs font-semibold tabular-nums text-foreground">
        {t('capacity.cell.bookedOfAvailable', {
          booked: formatHours(cell.bookedHours),
          available: formatHours(cell.capacityHours),
        })}
      </p>
      <p className={cn('text-xs font-medium', isAlert ? 'text-destructive' : 'text-muted-foreground')}>
        {describeCellHours(cell, cell.orders.length)}
      </p>
    </>
  )
}

/** One mechanic on one day: booked / available hours, or the absence reason in a grey cell. */
export function CapacityMechanicCell({ cell, timezone }: CapacityMechanicCellProps) {
  const isOff = cell.absence !== null || cell.capacityHours === 0
  const isAlert = cell.isOverbooked || (isOff && cell.orders.length > 0)

  return (
    <div
      data-absence={cell.absence ?? 'none'}
      data-overbooked={cell.isOverbooked ? 'true' : 'false'}
      className={cn(
        'flex h-full min-h-20 flex-col gap-2 rounded-md border p-1.5',
        isAlert ? 'border-destructive/40 bg-destructive/10' : isOff ? 'border-border bg-muted/50' : 'border-border bg-card',
      )}
    >
      <MechanicCellStatus cell={cell} isAlert={isAlert} />
      <CapacityOrderList orders={cell.orders} timezone={timezone} />
    </div>
  )
}
