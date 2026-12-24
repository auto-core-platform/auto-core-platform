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
 * A company without a contact person has an empty last name (AUT-2994), and saved widgets filter and group by that field:
 * it takes the company name then. A stored last name stays.
 */
function withLastNameFallback<T>(customer: T): T {
  const parts = customer as CustomerNameParts | null | undefined
  if (!parts || parts.last_name?.trim()) return customer
  const name = formatCustomerName(parts)
  return name ? { ...customer, last_name: name } : customer
}

/** Adds `customer_name` (company, otherwise first and last name), as the lists show the customer. */
function withCustomerName(customerOf: (row: object) => CustomerNameParts | null | undefined) {
  return (row: unknown): unknown =>
    row && typeof row === 'object' ? { ...row, customer_name: formatCustomerName(customerOf(row)) } : row
}

const withRowCustomerName = withCustomerName((row) => row as CustomerNameParts)
const withNestedName = withCustomerName((row) => (row as { customer?: CustomerNameParts | null }).customer)

/** `customer_name` is read from the stored names, before the last name takes the fallback. */
function withNestedCustomerName(row: unknown): unknown {
  const named = withNestedName(row)
  const customer = (named as { customer?: unknown } | null)?.customer
  return customer ? { ...(named as object), customer: withLastNameFallback(customer) } : named
}

const ROW_MAPPERS: Record<string, (row: unknown) => unknown> = {
  'pickerl-due': flattenPickerlDueRow,
  customers: (row) => withLastNameFallback(withRowCustomerName(row)),
  'workshop-orders': withNestedCustomerName,
  invoices: withNestedCustomerName,
  'sales-orders': withNestedCustomerName,
  'gewaehrleistung-due': (row) => withNestedCustomerName(withVehicleLabel(row)),
}

/** Maps the rows of sources whose API shape differs from the fields the widget source reads. */
export function normalizeWidgetRows(sourceKey: string, rows: unknown[]): unknown[] {
  const mapRow = ROW_MAPPERS[sourceKey]
  return mapRow ? rows.map(mapRow) : rows
}
