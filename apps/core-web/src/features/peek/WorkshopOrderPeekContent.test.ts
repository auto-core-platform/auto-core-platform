import { describe, expect, it } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { workshopOrderToListRow } from './WorkshopOrderPeekContent'

describe('workshopOrderToListRow (AUT-1882)', () => {
  it('leaves out the unknown year and empty make/model of a booking-created vehicle', () => {
    const order = {
      id: 'wo-1',
      order_number: 'WO-1',
      createdAt: '2026-12-06T10:00:00.000Z',
      status: 'SCHEDULED',
      vehicle: { id: 'v1', make: '', model: '', year: 0, plate: 'W-1' },
    } as unknown as WorkshopOrder
    expect(workshopOrderToListRow(order).vehicle).toBe('')
  })

  it('formats a complete vehicle', () => {
    const order = {
      id: 'wo-1',
      order_number: 'WO-1',
      createdAt: '2026-12-06T10:00:00.000Z',
      status: 'SCHEDULED',
      vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-1' },
    } as unknown as WorkshopOrder
    expect(workshopOrderToListRow(order).vehicle).toBe('2018 VW Golf')
  })
})
