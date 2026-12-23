import { describe, expect, it } from 'vitest'
import { formatDate } from '@/lib/format'
import { buildCustomerVehicleRows, getActiveOrders, type CustomerDetailResponse } from './customer-detail-model'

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

describe('buildCustomerVehicleRows (AUT-1756)', () => {
  it('shows the VIN of ended and active parties from the party vehicle, with no linked vehicle', () => {
    const rows = buildCustomerVehicleRows({
      id: 'customer-1',
      vehicles: [],
      vehicle_parties: [
        {
          id: 'party-ended',
          vehicle_id: 'v-1',
          role: 'OWNER',
          valid_from: '2020-05-01',
          valid_to: '2026-12-06',
          source: 'MANUAL',
          is_active: false,
          vehicle: { id: 'v-1', make: 'Audi', model: 'A4 Avant', plate: 'W-7741UA', vin: 'WAUZZZF40JUA00003' },
        },
        {
          id: 'party-no-vin',
          vehicle_id: 'v-2',
          role: 'OWNER',
          valid_from: null,
          valid_to: null,
          source: 'MANUAL',
          is_active: true,
          vehicle: { id: 'v-2', make: 'VW', model: 'Golf', plate: null, vin: null },
        },
      ],
    } as unknown as CustomerDetailResponse)
    expect(rows.map((row) => row.vin)).toEqual(['WAUZZZF40JUA00003', null])
  })

  it('shows an open order that fell off the history page (AUT-2814)', () => {
    const rows = getActiveOrders({
      id: 'customer-1',
      workshop_orders: [
        { id: 'wo-8', order_number: 'WO-8', status: 'INVOICED', createdAt: '2026-11-30T09:00:00.000Z', tasks: [] },
      ],
      open_workshop_orders: [
        { id: 'wo-7', order_number: 'WO-7', status: 'INTAKE', createdAt: '2026-01-05T09:00:00.000Z', tasks: [] },
      ],
      open_sales_orders: [
        { id: 'so-1', order_number: 'SO-1', status: 'CONFIRMED', total_amount: '5', createdAt: '2026-02-01T09:00:00.000Z' },
      ],
    } as unknown as CustomerDetailResponse)

    expect(rows.map((row) => row.id)).toEqual(['so-1', 'wo-7'])
  })
})

describe('getActiveOrders with a cancelled sales order (AUT-3360)', () => {
  it('leaves it out', () => {
    const createdAt = '2026-11-30T09:00:00.000Z'
    const rows = getActiveOrders({
      id: 'customer-1',
      sales_orders: [
        { id: 'so-open', order_number: 'SO-1', status: 'CONFIRMED', createdAt },
        { id: 'so-gone', order_number: 'SO-2', status: 'CANCELLED', createdAt },
      ],
    } as unknown as CustomerDetailResponse)

    expect(rows.map((row) => row.id)).toEqual(['so-open'])
  })
})
