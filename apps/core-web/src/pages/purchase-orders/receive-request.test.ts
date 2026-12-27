import { describe, expect, it } from 'vitest'
import type { PurchaseOrderItem } from '@/api/types'
import { receiptLines } from './receive-request'

const targets = {
  warehouses: [{ warehouseId: 'wh-1', generalBinCode: 'WH-GEN' }],
  bins: [{ catalogItemId: 'c1', warehouseId: 'wh-1', locationId: 'bin-1', code: 'A-01' }],
}
const jobLine = (received: number) =>
  ({
    id: 'i1',
    catalog_item_id: 'c1',
    quantity: 2,
    quantity_received: received,
    job_reservation: { status: 'ORDERED', toteCode: 'T-1' },
  }) as unknown as PurchaseOrderItem
const booked = (item: PurchaseOrderItem) =>
  receiptLines([item], { quantities: { i1: 1 }, decisions: { i1: 'ACCEPT' }, prices: { priceFields: () => ({}) } }, targets, 'wh-1')

describe('AUT-3300: booked bin of a job line', () => {
  it('WHEN the job line is open THEN the server places it and no bin is sent', () => {
    expect(booked(jobLine(0))[0]).not.toHaveProperty('locationId')
  })

  it('WHEN a surplus arrives on the full job line THEN it books into the bin the row shows', () => {
    expect(booked(jobLine(2))[0]).toMatchObject({ locationId: 'bin-1', overDelivery: 'ACCEPT' })
  })
})
