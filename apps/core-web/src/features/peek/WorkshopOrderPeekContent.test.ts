import { describe, expect, it } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { workshopOrderPeekDescription, workshopOrderPeekPhone, workshopOrderPeekTotal, workshopOrderToListRow } from './WorkshopOrderPeekContent'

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

describe('peek total and phone (AUT-2035)', () => {
  it('counts parts, fees and labor lines like the detail page', () => {
    const o = { id: 'x', tasks: [{ id: 't', lineItems: [{ type: 'PART', qty: 1, unitPrice: 5 }, { type: 'FEE', qty: 2, unitPrice: 1 }, { type: 'LABOR', qty: 1, unitPrice: 10 }] }] } as unknown as WorkshopOrder
    expect(workshopOrderPeekTotal(o)).toBe(17)
  })

  const order = {
    id: 'wo-1',
    callback_phone: '0664 111 22',
    customer: { phone: '+43 664 123 45 67' },
    tasks: [
      { id: 't1', lineItems: [{ type: 'PART', qty: 2, unitPrice: 19.9 }, { type: 'LABOR', qty: 1, unitPrice: 10 }] },
      { id: 't2' },
    ],
  } as unknown as WorkshopOrder

  it('sums the net lines of all tasks', () => {
    expect(workshopOrderPeekTotal(order)).toBeCloseTo(49.8)
  })

  it('builds a tel link from the customer phone and falls back to the callback phone', () => {
    expect(workshopOrderPeekPhone(order)).toEqual({ label: '+43 664 123 45 67', href: 'tel:+436641234567' })
    expect(workshopOrderPeekPhone({ ...order, customer: null } as unknown as WorkshopOrder)?.href).toBe('tel:066411122')
    expect(workshopOrderPeekPhone({ id: 'x' } as unknown as WorkshopOrder)).toBeNull()
  })
})

describe('workshopOrderPeekDescription (AUT-2333)', () => {
  it('leaves no dangling separator for a vehicle without make/model/year', () => {
    expect(workshopOrderPeekDescription({ customer: 'Erika Neumann', vehicle: '' })).toBe('Erika Neumann')
  })

  it('joins customer and vehicle label', () => {
    expect(workshopOrderPeekDescription({ customer: 'Erika Neumann', vehicle: '2019 Skoda Octavia' })).toBe(
      'Erika Neumann · 2019 Skoda Octavia',
    )
  })
})
