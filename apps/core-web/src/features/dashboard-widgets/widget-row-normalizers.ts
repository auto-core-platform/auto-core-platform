import type { components } from '@/api/generated/openapi'
import { formatCustomerName } from '@/lib/format-customer-name'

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

/** `GET /api/vehicle-stock/gewaehrleistung-due` nests make and model; the list shows them as one text, also without a plate. */
function withVehicleLabel(row: unknown): unknown {
  const vehicle = (row as { vehicle?: Partial<VehicleRow> | null } | null)?.vehicle
  if (!vehicle) return row
  return { ...(row as object), vehicle: { ...vehicle, label: [vehicle.make, vehicle.model].filter(Boolean).join(' ') } }
}

/** Maps the rows of sources whose API shape differs from the fields the widget source reads. */
export function normalizeWidgetRows(sourceKey: string, rows: unknown[]): unknown[] {
  if (sourceKey === 'pickerl-due') return rows.map(flattenPickerlDueRow)
  if (sourceKey === 'gewaehrleistung-due') return rows.map(withVehicleLabel)
  return rows
}
