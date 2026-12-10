import { describe, expect, it } from 'vitest'
import { formatDate } from '@/lib/format'
import { getActiveOrders, type CustomerDetailResponse } from './customer-detail-model'

// AUT-1118 closed fixture, never compared with the live clock: WO-2026-0074 was created
// 30.11.2026 and scheduled for Di 01.12.2026 08:00 Vienna = 07:00Z.
function customerWith(workshopOrders: Array<Record<string, unknown>>): CustomerDetailResponse {
  return {
    id: 'customer-1',
    workshop_orders: workshopOrders,
  } as unknown as CustomerDetailResponse
}

describe('getActiveOrders (customer detail)', () => {
  it('shows the appointment date of the vehicle tab order', () => {
    const rows = getActiveOrders(
      customerWith([
        {
          id: 'wo-74',
          order_number: 'WO-2026-0074',
          status: 'SCHEDULED',
          createdAt: '2026-11-30T09:00:00.000Z',
          scheduled_start_at: '2026-12-01T07:00:00.000Z',
          tasks: [],
        },
      ]),
    )

    expect(formatDate(rows[0].date)).toBe('01.12.2026')
  })

  it('falls back to the creation date without an appointment', () => {
    const rows = getActiveOrders(
      customerWith([
        {
          id: 'wo-74',
          order_number: 'WO-2026-0074',
          status: 'INTAKE',
          createdAt: '2026-11-30T09:00:00.000Z',
          scheduled_start_at: null,
          tasks: [],
        },
      ]),
    )

    expect(formatDate(rows[0].date)).toBe('30.11.2026')
  })

  it('leaves out a cancelled workshop order (AUT-1159)', () => {
    const rows = getActiveOrders(
      customerWith([
        { id: 'wo-1', order_number: 'WO-1', status: 'CANCELLED', createdAt: '2026-11-30T09:00:00.000Z', tasks: [] },
        { id: 'wo-2', order_number: 'WO-2', status: 'INTAKE', createdAt: '2026-11-30T09:00:00.000Z', tasks: [] },
      ]),
    )

    expect(rows.map((row) => row.id)).toEqual(['wo-2'])
  })
})
