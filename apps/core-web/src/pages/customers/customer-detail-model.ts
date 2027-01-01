import { formatCustomerName } from '@/lib/format-customer-name'
import type { components } from '@/api/generated/openapi'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import type {
  Customer,
  InvoiceStatus,
  NormalizedWorkshopTaskLineItem,
  SalesOrderStatus,
  Vehicle,
  WorkshopOrderStatus,
} from '@/api/types'

type SalesOrderSummary = {
  id: string
  order_number: string
  status: SalesOrderStatus
  total_amount: string | number
  createdAt: string
}

type WorkshopLineItemSummary = Pick<NormalizedWorkshopTaskLineItem, 'quantity' | 'unitPrice'>

type WorkshopTaskSummary = {
  lineItems?: WorkshopLineItemSummary[]
}

type WorkshopOrderSummary = {
  id: string
  order_number?: string
  status: WorkshopOrderStatus
  createdAt: string
  scheduled_start_at?: string | null
  vehicle_id?: string
  tasks?: WorkshopTaskSummary[]
  vehicle?: Vehicle | null
}

export type CustomerVehicleParty = components['schemas']['CustomerVehiclePartyDto']

export type CustomerVehicleRow = {
  key: string
  vehicle: { id: string; make: string; model: string; plate: string | null }
  vin: string | null
  role: CustomerVehicleParty['role']
  valid_from: string | null
  valid_to: string | null
  is_active: boolean
}

/**
 * Party rows, plus a read-time fallback: a vehicle linked only through `customer_id`, with no party
 * row at all, is listed as the owner because it is the customer's main contact.
 */
export function buildCustomerVehicleRows(customer: CustomerDetailResponse): CustomerVehicleRow[] {
  const vehicles = customer.vehicles ?? []
  const parties = customer.vehicle_parties ?? []
  const partyVehicleIds = new Set(parties.map((party) => party.vehicle_id))
  const partyRows: CustomerVehicleRow[] = parties.map((party) => ({
    key: party.id,
    vehicle: party.vehicle,
    vin: party.vehicle.vin ?? null,
    role: party.role,
    valid_from: party.valid_from,
    valid_to: party.valid_to,
    is_active: party.is_active,
  }))
  const fallbackRows: CustomerVehicleRow[] = vehicles
    .filter((vehicle) => !partyVehicleIds.has(vehicle.id))
    .map((vehicle) => ({
      key: `customer-id-${vehicle.id}`,
      vehicle: { id: vehicle.id, make: vehicle.make, model: vehicle.model, plate: vehicle.plate ?? null },
      vin: vehicle.vin ?? null,
      role: 'OWNER',
      valid_from: null,
      valid_to: null,
      is_active: true,
    }))
  return [...partyRows, ...fallbackRows]
}

export type InvoiceSummary = {
  id: string
  invoice_number: string | null
  status: InvoiceStatus
  date: string
  total_gross: string | number
  due_date?: string | null
  due_date_manual?: boolean
}

export type CustomerDetailResponse = Customer & {
  /** AUT-4905: all numbers, preferred first. */
  phone_numbers?: CustomerPhoneNumber[]
  /** The different payer, prefilled on new workshop orders. */
  default_bill_to_customer?: components['schemas']['CustomerBillToSummaryDto'] | null
  sales_orders?: SalesOrderSummary[]
  workshop_orders?: WorkshopOrderSummary[]
  invoices?: InvoiceSummary[]
  /** All open orders, loaded independently of the history page. */
  open_sales_orders?: SalesOrderSummary[]
  open_workshop_orders?: WorkshopOrderSummary[]
  invoices_meta?: components['schemas']['CustomerHistoryMetaDto']
  vehicles?: Vehicle[]
  /** Vehicles by party role, including ended parties and previous owners. */
  vehicle_parties?: CustomerVehicleParty[]
  communication_controller_legal_entity_ids?: string[]
}

export type ActiveOrderRow = {
  id: string
  type: 'Sales' | 'Service'
  number: string
  createdAt: string
  /** Date shown in the tab: appointment for workshop orders, creation date otherwise. */
  date: string
  status: SalesOrderStatus | WorkshopOrderStatus
  total: number
}

export function toNumber(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function getWorkshopOrderTotal(order: WorkshopOrderSummary) {
  return (order.tasks ?? []).reduce((taskSum, task) => {
    const lineItems = task.lineItems ?? []
    const taskTotal = lineItems.reduce(
      (lineSum, line) => lineSum + toNumber(line.quantity) * toNumber(line.unitPrice),
      0,
    )
    return taskSum + taskTotal
  }, 0)
}

export function getCustomerDisplayName(customer: Pick<Customer, 'type' | 'company_name' | 'first_name' | 'last_name'>) {
  return formatCustomerName(customer)
}

/** Non-invoiced sales and workshop orders of the customer, newest first. */
export function getActiveOrders(customer: CustomerDetailResponse): ActiveOrderRow[] {
  const salesActive: ActiveOrderRow[] = (customer.open_sales_orders ?? customer.sales_orders ?? [])
    .filter((order) => order.status !== 'INVOICED' && order.status !== 'CANCELLED' && order.status !== 'QUOTE_REJECTED')
    .map((order) => ({
      id: order.id,
      type: 'Sales',
      number: order.order_number || `#${order.id.slice(0, 8)}`,
      createdAt: order.createdAt,
      date: order.createdAt,
      status: order.status,
      total: toNumber(order.total_amount),
    }))

  const workshopActive: ActiveOrderRow[] = (customer.open_workshop_orders ?? customer.workshop_orders ?? [])
    .filter((order) => order.status !== 'INVOICED' && order.status !== 'CANCELLED')
    .map((order) => ({
      id: order.id,
      type: 'Service',
      number: order.order_number ?? `#${order.id}`,
      createdAt: order.createdAt,
      date: order.scheduled_start_at ?? order.createdAt,
      status: order.status,
      total: getWorkshopOrderTotal(order),
    }))

  return [...salesActive, ...workshopActive].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
}
