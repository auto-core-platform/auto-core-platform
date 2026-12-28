import { describe, expect, it } from 'vitest'
import { formatDate } from '@/lib/format'
import {
  getActiveOrders,
  getOpenOrdersForHolderChange,
  type VehicleDetailResponse,
  type VehicleSalesOrderSummary,
  type VehicleWorkshopOrderSummary,
} from './vehicle-detail-model'

// AUT-1118 closed fixture, never compared with the live clock: WO-2026-0074 was created
// 30.11.2026 and scheduled for Di 01.12.2026 08:00 Vienna = 07:00Z.
function workshopOrder(overrides: Partial<VehicleWorkshopOrderSummary> = {}): VehicleWorkshopOrderSummary {
  return {
    id: 'wo-74',
    order_number: 'WO-2026-0074',
    status: 'SCHEDULED',
    createdAt: '2026-11-30T09:00:00.000Z',
    scheduled_start_at: '2026-12-01T07:00:00.000Z',
    tasks: [],
    ...overrides,
  }
}

function salesOrder(overrides: Partial<VehicleSalesOrderSummary> = {}): VehicleSalesOrderSummary {
  return {
    id: 'so-1',
    order_number: 'SO-2026-0001',
    status: 'CONFIRMED',
    total_amount: '1500',
    createdAt: '2026-11-28T10:00:00.000Z',
    ...overrides,
  }
}

function vehicleWith(
  workshopOrders: VehicleWorkshopOrderSummary[],
  salesOrders: VehicleSalesOrderSummary[] = [],
): VehicleDetailResponse {
  return {
    id: 'vehicle-1',
    workshop_orders: workshopOrders,
    sales_orders: salesOrders,
  } as unknown as VehicleDetailResponse
}

describe('getActiveOrders (vehicle detail)', () => {
  it('shows the appointment date for a scheduled workshop order', () => {
    const rows = getActiveOrders(vehicleWith([workshopOrder()]))

    expect(formatDate(rows[0].scheduledAt)).toBe('01.12.2026')
  })

  it('leaves a cancelled sales order out (AUT-3360)', () => {
    const rows = getActiveOrders(
      vehicleWith([], [salesOrder({ id: 'so-open' }), salesOrder({ id: 'so-gone', status: 'CANCELLED' })]),
    )

    expect(rows.map((row) => row.id)).toEqual(['so-open'])
  })

  it('has no appointment date when the workshop order has no appointment', () => {
    const rows = getActiveOrders(vehicleWith([workshopOrder({ scheduled_start_at: null })]))

    expect(rows[0].scheduledAt).toBeNull()
    expect(formatDate(rows[0].createdAt)).toBe('30.11.2026')
  })

  it('shows the Vienna date when the appointment crosses the UTC midnight boundary', () => {
    // 2026-11-30T23:30:00Z is 01.12.2026 00:30 in Vienna (UTC+1 in winter).
    const rows = getActiveOrders(vehicleWith([workshopOrder({ scheduled_start_at: '2026-11-30T23:30:00.000Z' })]))

    expect(formatDate(rows[0].scheduledAt)).toBe('01.12.2026')
  })

  it('keeps the creation date for sales orders', () => {
    const rows = getActiveOrders(vehicleWith([], [salesOrder()]))

    expect(rows[0].scheduledAt).toBeNull()
    expect(formatDate(rows[0].createdAt)).toBe('28.11.2026')
  })

  it('sorts by creation date, not by the displayed appointment date', () => {
    const rows = getActiveOrders(
      vehicleWith(
        [workshopOrder({ createdAt: '2026-11-25T09:00:00.000Z', scheduled_start_at: '2026-12-20T07:00:00.000Z' })],
        [salesOrder()],
      ),
    )

    expect(rows.map((row) => row.number)).toEqual(['SO-2026-0001', 'WO-2026-0074'])
  })
})

describe('open orders beyond the history page (AUT-3635)', () => {
  const holder = { id: 'cust-1' } as NonNullable<VehicleDetailResponse['customer']>
  const old = workshopOrder({ id: 'wo-old', order_number: 'WO-2026-0001', status: 'IN_PROGRESS', customer_id: 'cust-1' })
  const vehicle = {
    ...vehicleWith([workshopOrder({ status: 'INVOICED', customer_id: 'cust-1' })]),
    customer: holder,
    open_workshop_orders: [old],
    open_sales_orders: [salesOrder({ customer_id: 'cust-1' })],
  }

  it('takes active orders from the complete open lists', () => {
    expect(getActiveOrders(vehicle).map((row) => row.id)).toEqual(['wo-old', 'so-1'])
  })

  it('names every open order of the holder at the holder change', () => {
    expect(getOpenOrdersForHolderChange(vehicle).map((row) => row.id)).toEqual(['wo-old', 'so-1'])
  })
})
