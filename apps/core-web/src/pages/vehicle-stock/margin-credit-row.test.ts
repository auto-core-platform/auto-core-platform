import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'
import type { VehicleStockMarginReportRow } from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { creditRowLabel, marginRowPath } from './margin-credit-row'

const t = ((key: string, options?: { invoice?: string }) =>
  key === 'reports.lateCostRow'
    ? deVehicleStock.reports.lateCostRow.replace('{{invoice}}', options?.invoice ?? '')
    : key) as unknown as TFunction<'vehicleStock'>
const row = { id: 'sale-1', invoice_number: 'RE-2026-0001', credit_note_id: null, late_cost: true } as VehicleStockMarginReportRow

describe('margin report row of a cost booked after the sale (AUT-3589)', () => {
  it('WHEN a cost was booked after the sale THEN its row is named as late cost and opens the sale', () => {
    expect(creditRowLabel(row, t)).toBe('Kosten-Nachtrag zu RE-2026-0001')
    expect(marginRowPath(row)).toBe('/vehicle-stock/sales/sale-1')
  })
})
