import type { WorkshopOrder, WorkshopTask, WorkshopTaskLineItem } from '../types'

type RawWorkshopTask = Omit<WorkshopTask, 'lineItems' | 'mechanicNotes'> & {
  lineItems?: WorkshopTaskLineItem[]
  line_items?: WorkshopTaskLineItem[]
  mechanicNotes?: string | null
  mechanic_notes?: string | null
}

export type RawWorkshopOrder = Omit<WorkshopOrder, 'tasks'> & {
  tasks?: RawWorkshopTask[]
  orderNumber?: string
  reportedIssue?: string
  reported_issue?: string
  mechanicId?: string | null
  mechanic_id?: string | null
  bayId?: string | null
  bay_id?: string | null
  stagingLocationId?: string | null
  staging_location_id?: string | null
  scheduledStartAt?: string | null
  scheduled_start_at?: string | null
  scheduledEndAt?: string | null
  scheduled_end_at?: string | null
}

function normalizeTask(task: RawWorkshopTask): WorkshopTask {
  return {
    ...task,
    mechanicNotes: task.mechanicNotes ?? task.mechanic_notes ?? '',
    lineItems: task.lineItems ?? task.line_items ?? [],
  }
}

/** The API answers in snake_case; readers use either spelling (AUT-3822). */
function normalizeSchedule(order: RawWorkshopOrder) {
  const start = order.scheduled_start_at ?? order.scheduledStartAt ?? null
  const end = order.scheduled_end_at ?? order.scheduledEndAt ?? null
  return { scheduled_start_at: start, scheduledStartAt: start, scheduled_end_at: end, scheduledEndAt: end }
}

export function normalizeOrder(order: RawWorkshopOrder): WorkshopOrder {
  return {
    ...order,
    order_number: order.order_number ?? order.orderNumber ?? order.id,
    reportedIssue: order.reportedIssue ?? order.reported_issue ?? '',
    mechanicId: order.mechanicId ?? order.mechanic_id ?? null,
    mechanic_id: order.mechanic_id ?? order.mechanicId ?? null,
    ...normalizeSchedule(order),
    bayId: order.bayId ?? order.bay_id ?? null,
    bay_id: order.bay_id ?? order.bayId ?? null,
    stagingLocationId: order.stagingLocationId ?? order.staging_location_id ?? null,
    staging_location_id: order.staging_location_id ?? order.stagingLocationId ?? null,
    tasks: (order.tasks ?? []).map(normalizeTask),
  }
}
