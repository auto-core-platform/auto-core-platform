import type { PlannerBooking } from '@/api/workshop'

export function plannerBooking(
  id: string,
  start: string,
  end: string,
  overrides: Partial<PlannerBooking> = {},
): PlannerBooking {
  return {
    orderId: id,
    orderNumber: `WO-2026-${id}`,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    bayId: 'bay-2',
    scheduledStartAt: `2026-08-21T${start}:00Z`,
    scheduledEndAt: `2026-08-21T${end}:00Z`,
    vehicle: { id: `vehicle-${id}`, make: 'VW', model: 'Golf', year: 2020, plate: `W-${id}A` },
    ...overrides,
  }
}
