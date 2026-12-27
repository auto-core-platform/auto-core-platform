import { formatCustomerName } from '@/lib/format-customer-name'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import type { VehicleSale } from '@/api/vehicle-stock'
import type {
  Customer,
  InvoiceStatus,
  SalesOrderStatus,
  Vehicle,
  WorkshopOrderStatus,
} from '@/api/types'
import type { components } from '@/api/generated/openapi'

export type VehicleSalesOrderSummary = {
  id: string
  order_number: string
  status: SalesOrderStatus
  total_amount: string | number
  createdAt: string
  customer_id?: string | null
}

type VehicleWorkshopLine = {
  quantity?: string | number
  unit_price?: string | number
  qty?: string | number
  unitPrice?: string | number
  description?: string
}

type VehicleWorkshopTask = {
  title?: string
  line_items?: VehicleWorkshopLine[]
  lineItems?: VehicleWorkshopLine[]
}

export type VehicleWorkshopOrderSummary = {
  id: string
  order_number?: string
  status: WorkshopOrderStatus
  createdAt: string
  customer_id?: string | null
  scheduled_start_at?: string | null
  odometer?: number | null
  reported_issue?: string | null
  tasks?: VehicleWorkshopTask[]
}

export type VehicleInvoiceSummary = {
  id: string
  invoice_number: string | null
  status: InvoiceStatus
  date: string
  total_gross: string | number
  customer_id?: string | null
}

export type VehicleDetailResponse = Vehicle & {
  customer?: Customer | null
  sales_orders?: VehicleSalesOrderSummary[]
  workshop_orders?: VehicleWorkshopOrderSummary[]
  invoices?: VehicleInvoiceSummary[]
  /** Every open order, however old; the history lists above are paged. */
  open_sales_orders?: VehicleSalesOrderSummary[]
  open_workshop_orders?: VehicleWorkshopOrderSummary[]
  invoices_meta?: components['schemas']['CustomerHistoryMetaDto']
  other_customers?: components['schemas']['VehicleOtherCustomerDto'][]
  workshop_orders_meta?: components['schemas']['CustomerHistoryMetaDto']
  pickerl_due?: components['schemas']['PickerlDueDto']
  open_due_dates?: components['schemas']['VehicleOpenDueDateDto'][]
  sales?: VehicleSale[]
}

export type ActiveOrderRow = {
  id: string
  type: 'Sales' | 'Service'
  number: string
  createdAt: string
  /** Appointment of a workshop order; sales orders have none. */
  scheduledAt: string | null
  status: SalesOrderStatus | WorkshopOrderStatus
  total: number
  customerId?: string | null
}

export function toNumber(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

export function getCustomerName(customer: Customer) {
  return formatCustomerName(customer)
}

export function getWorkshopOrderTotal(order: VehicleWorkshopOrderSummary) {
  return (order.tasks ?? []).reduce((taskSum, task) => {
    const lines = task.line_items ?? task.lineItems ?? []
    const total = lines.reduce(
      (sum, line) => sum + toNumber(line.quantity ?? line.qty) * toNumber(line.unit_price ?? line.unitPrice),
      0,
    )
    return taskSum + total
  }, 0)
}

/** Page title; falls back to the plate, then `fallback`, when make/model/year are unknown. */
export function getVehicleTitle(vehicle: VehicleDetailResponse, fallback: string) {
  return formatVehicleLabel(vehicle) || vehicle.plate || fallback
}


/** First registration date as `YYYY-MM-DD` for date inputs and the NoVA preview. */
export function getFirstRegistrationDate(vehicle: VehicleDetailResponse) {
  return typeof vehicle.first_registration_date === 'string'
    ? vehicle.first_registration_date.slice(0, 10)
    : vehicle.first_registration_date ?? null
}

/** The complete open-order lists of the API; the history page is the fallback when they are absent. */
function orderSources(vehicle: VehicleDetailResponse) {
  return {
    sales: vehicle.open_sales_orders ?? vehicle.sales_orders ?? [],
    workshop: vehicle.open_workshop_orders ?? vehicle.workshop_orders ?? [],
  }
}

/** Sales and workshop orders that are not invoiced yet, newest first. */
export function getActiveOrders(vehicle: VehicleDetailResponse): ActiveOrderRow[] {
  const activeSalesOrders: ActiveOrderRow[] = orderSources(vehicle).sales
    .filter((order) => order.status !== 'INVOICED' && order.status !== 'CANCELLED' && order.status !== 'QUOTE_REJECTED')
    .map((order) => ({
      id: order.id,
      type: 'Sales',
      number: order.order_number || `#${order.id.slice(0, 8)}`,
      createdAt: order.createdAt,
      scheduledAt: null,
      status: order.status,
      total: toNumber(order.total_amount),
      customerId: order.customer_id,
    }))

  const activeWorkshopOrders: ActiveOrderRow[] = orderSources(vehicle).workshop
    .filter((order) => order.status !== 'INVOICED' && order.status !== 'CANCELLED')
    .map((order) => ({
      id: order.id,
      type: 'Service',
      number: order.order_number ?? `#${order.id.slice(0, 8)}`,
      createdAt: order.createdAt,
      scheduledAt: order.scheduled_start_at ?? null,
      status: order.status,
      total: getWorkshopOrderTotal(order),
      customerId: order.customer_id,
    }))

  return [...activeSalesOrders, ...activeWorkshopOrders].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
}

/** Open (not yet invoiced) orders that stay with the current holder when the vehicle is re-assigned. */
export function getOpenOrdersForHolderChange(vehicle: VehicleDetailResponse): ActiveOrderRow[] {
  const holderId = vehicle.customer?.id
  if (!holderId) return []
  const { sales, workshop } = orderSources(vehicle)
  const ownIds = new Set(
    [...sales, ...workshop]
      .filter((order) => order.customer_id === holderId)
      .map((order) => order.id),
  )
  return getActiveOrders(vehicle).filter((order) => ownIds.has(order.id))
}
