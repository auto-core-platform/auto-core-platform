import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'

import type { AvailabilityKind } from './loaner-availability'
import { LoanerBookVehicleButton, type LoanerFleetButtonProps } from './LoanerBookVehicleButton'
import type { FleetRow } from './loaner-fleet-rows'

function busyText(kind: AvailabilityKind, t: TFunction<'workshop'>, orderNumber: string | undefined) {
  if (kind === 'overdue') return t('loaner.finder.state.overdue')
  if (kind === 'order') return t('loaner.availability.openOrder', { orderNumber })
  return kind === 'maintenance' ? t('loaner.availability.maintenance') : t('loaner.availability.busy')
}

/** The fleet columns; once a period is searched, "book" stands right after the name (on screen without sideways scrolling). */
export function withPeriodColumn(
  columns: ColumnDef<FleetRow>[],
  { kinds, ...options }: Omit<Parameters<typeof periodColumn>[0], 'kinds'> & { kinds: ReadonlyMap<string, AvailabilityKind> | null },
): ColumnDef<FleetRow>[] {
  return kinds ? [columns[0], periodColumn({ ...options, kinds }), ...columns.slice(1)] : columns
}

/** "In the period": book a free vehicle from its row, else say why it is not free. */
function periodColumn({
  t,
  kinds,
  orderNumbers,
  buttonProps,
  onBook,
}: {
  t: TFunction<'workshop'>
  kinds: ReadonlyMap<string, AvailabilityKind>
  orderNumbers?: ReadonlyMap<string, string | undefined>
  buttonProps: LoanerFleetButtonProps
  onBook: (vehicleId: string) => void
}): ColumnDef<FleetRow> {
  return {
    id: 'actions',
    header: t('loaner.finder.inPeriod'),
    cell: ({ row }) => {
      const kind = kinds.get(row.original.id)
      if (!kind) return null
      if (kind !== 'free') return <span className='text-sm text-muted-foreground'>{busyText(kind, t, orderNumbers?.get(row.original.id))}</span>
      return (
        <LoanerBookVehicleButton
          vehicle={row.original}
          buttonProps={buttonProps}
          onBook={() => onBook(row.original.id)}
          className='h-11'
          label={t('loaner.finder.book')}
          ariaLabel={t('loaner.finder.bookAria', { name: row.original.displayName })}
        />
      )
    },
  }
}
