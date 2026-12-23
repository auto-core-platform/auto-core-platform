import type { components } from '@/api/generated/openapi'
import { formatCustomerName, type CustomerNameParts } from '@/lib/format-customer-name'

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

/**
 * A company without a contact person has an empty last name (AUT-2994), and the widgets show, group and filter customers
 * by that field: it takes the company name then. A stored last name stays, so saved filters and groupings keep matching.
 */
function withCustomerName<T>(customer: T): T {
  const parts = customer as CustomerNameParts | null | undefined
  if (!parts || parts.last_name?.trim()) return customer
  const name = formatCustomerName(parts)
  return name ? { ...customer, last_name: name } : customer
}

function withNestedCustomerName(row: unknown): unknown {
  const customer = (row as { customer?: unknown } | null)?.customer
  return customer ? { ...(row as object), customer: withCustomerName(customer) } : row
}

const ROW_MAPPERS: Record<string, (row: unknown) => unknown> = {
  'workshop-orders': withNestedCustomerName,
  invoices: withNestedCustomerName,
  'sales-orders': withNestedCustomerName,
  customers: withCustomerName,
  'pickerl-due': flattenPickerlDueRow,
  'gewaehrleistung-due': (row) => withNestedCustomerName(withVehicleLabel(row)),
}

/** Maps the rows of sources whose API shape differs from the fields the widget source reads. */
export function normalizeWidgetRows(sourceKey: string, rows: unknown[]): unknown[] {
  const mapRow = ROW_MAPPERS[sourceKey]
  return mapRow ? rows.map((row) => mapRow(row)) : rows
}
