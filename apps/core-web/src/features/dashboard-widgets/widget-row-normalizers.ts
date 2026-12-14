import type { components } from '@/api/generated/openapi'
import { formatCustomerName } from '@/components/vehicles/pickerl-due-columns'

type VehicleRow = components['schemas']['VehicleResponseDto']

/** `GET /api/vehicles/pickerl-due` sends vehicle rows with nested `customer` and `pickerl_due`; the source reads flat fields. */
function flattenPickerlDueRow(row: unknown): unknown {
  if (!row || typeof row !== 'object') return row
  const vehicle = row as VehicleRow
  return {
    ...vehicle,
    vehicle: `${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim(),
    customer: formatCustomerName(vehicle.customer),
    status: vehicle.pickerl_due?.status || 'UNKNOWN',
  }
}

/** Maps the rows of sources whose API shape differs from the fields the widget source reads. */
export function normalizeWidgetRows(sourceKey: string, rows: unknown[]): unknown[] {
  return sourceKey === 'pickerl-due' ? rows.map(flattenPickerlDueRow) : rows
}
