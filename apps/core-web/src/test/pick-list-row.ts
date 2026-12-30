import type { WorkshopPickListRow } from '@/api/workshop/picking'

/** A pick queue row as `GET /workshop/pick-list` answers it. */
export function pickListRow(overrides: Partial<WorkshopPickListRow> = {}): WorkshopPickListRow {
  return {
    id: 'wo-1',
    order_number: 'WO-2026-0001',
    status: 'IN_PROGRESS',
    priority: null,
    customer_name: 'Erika Muster',
    vehicle: { make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-1' },
    mechanic_name: null,
    scheduled_start_at: null,
    staging_location_id: null,
    box_to_return: false,
    pick_stage: null,
    pick_approval: null,
    staging: { done: 0, total: 1, started: 0, state: 'open' },
    progress: { open: 1, total: 1 },
    ...overrides,
  }
}
