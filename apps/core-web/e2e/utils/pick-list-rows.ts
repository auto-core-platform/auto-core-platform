import { createMockListResponse } from './mock-factories'

/**
 * AUT-4116: `GET /workshop/pick-list` answers with queue rows, not full orders. Specs describe the order they open in
 * the pick window; this derives the row the API would send for it.
 */
type MockLine = {
  type?: string
  catalogItemId?: string | null
  qty?: number
  partExecutionStatus?: string | null
  pickedQty?: number
  pickExcluded?: boolean
  standardFeeId?: string | null
}

type MockOrder = {
  id: string
  order_number?: string | null
  orderNumber?: string | null
  status: string
  priority?: string | null
  customer?: { type?: string; company_name?: string | null; first_name?: string | null; last_name?: string | null } | null
  vehicle?: { make?: string; model?: string; year?: number; plate?: string | null }
  mechanic_name?: string | null
  scheduled_start_at?: string | null
  scheduledStartAt?: string | null
  staging_location_id?: string | null
  stagingLocationId?: string | null
  aborted_at?: string | null
  pick_stage?: string | null
  pick_approval?: string | null
  tasks?: Array<{ lineItems?: MockLine[] }>
}

const DONE = new Set(['STAGED', 'CONSUMED'])

function progressOf(order: MockOrder) {
  const lines = (order.tasks ?? []).flatMap((task) => task.lineItems ?? []).filter((line) => line.type === 'PART' && Number(line.qty) > 0)
  const pickable = lines.filter((line) => line.catalogItemId)
  const free = lines.filter(
    (line) =>
      !line.catalogItemId &&
      !line.pickExcluded &&
      !line.standardFeeId &&
      (!line.partExecutionStatus || line.partExecutionStatus === 'REQUESTED'),
  ).length
  const live = pickable.filter((line) => line.partExecutionStatus !== 'CANCELLED')
  const isDone = (line: MockLine) => DONE.has(line.partExecutionStatus ?? '')
  const done = live.filter(isDone).length
  const started = live.filter((line) => !isDone(line) && (line.pickedQty ?? 0) > 0).length
  const total = live.length + free
  const picked = live[0]?.pickedQty ?? 0
  const lone = free === 0 && live.length === 1 && done === 0 && picked > 0 && picked < Number(live[0].qty)
  return {
    staging: {
      done,
      total,
      started,
      state: done === 0 && started === 0 ? 'open' : done < total ? 'partial' : 'ready',
      ...(lone ? { quantity: { picked, required: Number(live[0].qty) } } : {}),
    },
    progress: { open: live.length - done + free, total: pickable.length + free },
  }
}

function customerName({ customer }: MockOrder) {
  if (!customer) return null
  if (customer.type === 'COMPANY' && customer.company_name) return customer.company_name
  return `${customer.first_name ?? ''} ${customer.last_name ?? ''}`.trim()
}

function toPickListRow(order: MockOrder) {
  return {
    id: order.id,
    order_number: order.order_number ?? order.orderNumber ?? order.id,
    status: order.status,
    priority: order.priority ?? null,
    customer_name: customerName(order),
    vehicle: {
      make: order.vehicle?.make ?? '',
      model: order.vehicle?.model ?? '',
      year: order.vehicle?.year ?? 0,
      plate: order.vehicle?.plate ?? null,
    },
    mechanic_name: order.mechanic_name ?? null,
    scheduled_start_at: order.scheduled_start_at ?? order.scheduledStartAt ?? null,
    staging_location_id: order.staging_location_id ?? order.stagingLocationId ?? null,
    box_to_return: order.status === 'CANCELLED' || Boolean(order.aborted_at),
    pick_stage: order.pick_stage ?? null,
    pick_approval: order.pick_approval ?? null,
    ...progressOf(order),
  }
}

export function createMockPickListResponse(orders: unknown[]) {
  return createMockListResponse((orders as MockOrder[]).map(toPickListRow))
}
