import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import type { WorkshopOrder } from '@/api/types'
import { prepOrderValue, selectOpenPrepOrders } from './vehicle-stock-prep-orders'
import { createVehicleStockDetailActions, type VehicleStockDetailRecord } from './vehicle-stock-actions'

const order = (overrides: Record<string, unknown>) =>
  ({ id: 'o', vehicle_id: 'veh-1', status: 'IN_PROGRESS', purpose: 'STOCK_PREP', createdAt: '2026-12-01T00:00:00.000Z', ...overrides }) as unknown as WorkshopOrder

describe('selectOpenPrepOrders (AUT-1705)', () => {
  it.each([
    { status: 'SCHEDULED', kept: true },
    { status: 'INTAKE', kept: true },
    { status: 'IN_PROGRESS', kept: true },
    { status: 'COMPLETED', kept: false },
    { status: 'INVOICED', kept: false },
  ])('keeps a $status stock prep: $kept', ({ status, kept }) => {
    expect(selectOpenPrepOrders([order({ status })], 'veh-1')).toHaveLength(kept ? 1 : 0)
  })

  it('drops customer repairs and other vehicles and lists the newest first', () => {
    const result = selectOpenPrepOrders([
      order({ id: 'old', createdAt: '2026-11-01T00:00:00.000Z' }),
      order({ id: 'repair', purpose: 'CUSTOMER_REPAIR' }),
      order({ id: 'new', createdAt: '2026-12-05T00:00:00.000Z' }),
      order({ id: 'other-vehicle', vehicle_id: 'veh-2' }),
    ], 'veh-1')
    expect(result.map((entry) => entry.id)).toEqual(['new', 'old'])
  })
})

describe('prepOrderValue (AUT-1705)', () => {
  it.each([
    { name: 'no tasks', tasks: undefined, expected: 0 },
    { name: 'sums qty x unit price over all tasks', tasks: [{ lineItems: [{ qty: 2, unitPrice: 50 }] }, { lineItems: [{ qty: 1, unitPrice: 25.5 }] }], expected: 125.5 },
    { name: 'leaves out cancelled lines', tasks: [{ lineItems: [{ qty: 2, unitPrice: 50 }, { qty: 1, unitPrice: 30, partExecutionStatus: 'CANCELLED' }] }], expected: 100 },
  ])('$name', ({ tasks, expected }) => {
    expect(prepOrderValue({ tasks } as unknown as WorkshopOrder)).toBe(expected)
  })
})

describe('stock prep registry action (AUT-1705)', () => {
  const t = ((key: string) => key) as unknown as TFunction<'vehicleStock'>
  const { stockPrep } = createVehicleStockDetailActions(t)
  const vehicle = (stock_status: string, openPrepOrderId: string | null = null) =>
    ({ id: 'veh-1', stock_status, openPrepOrderId }) as unknown as VehicleStockDetailRecord

  it.each([
    { status: 'IN_STOCK', prep: null, enabled: true, label: 'stockDetail.stockPrep' },
    { status: 'IN_PREPARATION', prep: 'wo-1', enabled: true, label: 'stockDetail.openPrep' },
    { status: 'IN_PREPARATION', prep: null, enabled: false, label: 'stockDetail.stockPrep' },
    { status: 'SOLD', prep: null, enabled: false, label: 'stockDetail.stockPrep' },
  ])('$status with prep $prep: enabled $enabled, label $label', ({ status, prep, enabled, label }) => {
    const record = vehicle(status, prep)
    expect(stockPrep.isEnabled(record)).toBe(enabled)
    expect(stockPrep.labelFor?.(record)).toBe(label)
    expect(stockPrep.unavailableReason?.(record)).toBe('stockDetail.unavailableReason')
  })

  it('opens the running order instead of starting another', async () => {
    const navigate = vi.fn()
    const startPrep = vi.fn()
    await stockPrep.run(vehicle('IN_PREPARATION', 'wo-1'), { navigate, startPrep })
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/wo-1')
    expect(startPrep).not.toHaveBeenCalled()
  })

  it('starts a prep when none runs', async () => {
    const navigate = vi.fn()
    const startPrep = vi.fn()
    await stockPrep.run(vehicle('IN_STOCK'), { navigate, startPrep })
    expect(startPrep).toHaveBeenCalledOnce()
    expect(navigate).not.toHaveBeenCalled()
  })
})
