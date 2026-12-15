import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { StockKeyFigures, stockMargin } from './stock-key-figures'
import { computeSalePriceInsight } from './vehicle-sale-price-insight'
import { vehicleFromSale } from './sale-vehicle'
import { VehicleSaleTaxPreview } from './VehicleSalePreviews'
import { useReportMarginAccess, withoutCostSort } from './use-report-margin-access'
import { renderHook } from '@testing-library/react'

const role = vi.hoisted(() => ({ current: 'SALES' as 'SALES' | 'ADMIN' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useAccess: () => forRole(role.current) }
})
vi.mock('@/api/vehicle-listing', () => ({
  useVehicleListing: () => ({ data: { price_display: { price_gross_eur: '24990.00' } }, isLoading: false, isError: false }),
}))

const base = {
  id: 'veh-1', make: 'Volvo', model: 'V60', year: 2021, vin: 'YV1', stock_status: 'IN_STOCK',
  inventory_role: 'USED', plate: 'W-12345X', location: { id: 'l1', name: 'Vehicle Lot' },
  stock_received_at: '2026-01-01T10:00:00.000Z',
  purchases: [{ id: 'p1', purchase_number: 'VP-1', status: 'RECEIVED' }],
}
const withCost = { ...base, cost_basis: '23500.00' } as unknown as VehicleStockDetail
const withoutCost = base as unknown as VehicleStockDetail
const sale = { cost_basis_preview: 23500, margin_vat_preview: 120 } as unknown as VehicleSale

afterEach(() => {
  cleanup()
  role.current = 'SALES'
})

describe('cost basis hidden without vehicle_stock.cost.read (AUT-1714)', () => {
  it('role matrix: only OWNER and ADMIN hold the cost permission by default', () => {
    for (const [name, expected] of [['ADMIN', true], ['SALES', false]] as const) {
      expect(accessForRole(name).permissions.has('vehicle_stock.cost.read' as never)).toBe(expected)
    }
    expect(accessForRole('ACCOUNTING').permissions.has('vehicle_stock.cost.read' as never)).toBe(false)
    expect(accessForRole('TECH').permissions.has('vehicle_stock.cost.read' as never)).toBe(false)
  })

  it('WHEN the API omits cost_basis THEN key figures show neither cost nor margin but the rest', () => {
    render(<MemoryRouter><StockKeyFigures vehicle={withoutCost} vehicleId="veh-1" /></MemoryRouter>)
    expect(screen.queryByTestId('stock-figure-cost')).toBeNull()
    expect(screen.queryByTestId('stock-figure-margin')).toBeNull()
    expect(screen.getByTestId('stock-figure-price')).toHaveTextContent(/24\.990/)
    expect(screen.getByTestId('stock-figure-location')).toHaveTextContent('Vehicle Lot')
  })

  it('WHEN cost_basis is delivered THEN key figures show cost and margin', () => {
    render(<MemoryRouter><StockKeyFigures vehicle={withCost} vehicleId="veh-1" /></MemoryRouter>)
    expect(screen.getByTestId('stock-figure-cost')).toHaveTextContent(/23\.500/)
    expect(screen.getByTestId('stock-figure-margin')).toHaveTextContent(/1\.490/)
  })

  it('WHEN SALES opens the sale THEN the tax preview shows the tax mode only, no cost basis or margin VAT', () => {
    render(<VehicleSaleTaxPreview sale={sale} vehicle={withoutCost} />)
    expect(screen.queryByText(/Kostenbasis/)).toBeNull()
    expect(screen.queryByText(/120/)).toBeNull()
    expect(screen.getAllByText(/Besteuerung/i).length).toBeGreaterThan(0)
  })

  it('WHEN ADMIN opens the sale THEN the tax preview shows cost basis and margin VAT', () => {
    role.current = 'ADMIN'
    render(<VehicleSaleTaxPreview sale={sale} vehicle={withCost} />)
    expect(screen.getByText(/Kostenbasis/)).toBeInTheDocument()
    expect(screen.getByText(/23\.500/)).toBeInTheDocument()
  })

  it('computes the listing deviation without a margin when the cost is unknown', () => {
    expect(computeSalePriceInsight(24000, 24990, undefined)).toMatchObject({ deviation: -990, margin: null })
    expect(computeSalePriceInsight(24000, 24990, '20000.00')).toMatchObject({ margin: 4000 })
    expect(computeSalePriceInsight(24000, null, '20000.00')).toBeNull()
    expect(stockMargin(24990, undefined)).toBeNull()
  })

  it('does not invent a cost basis for the vehicle of a sale without cost preview', () => {
    const vehicle = vehicleFromSale({ vehicle: base } as unknown as VehicleSale)
    expect(vehicle?.cost_basis).toBeUndefined()
    expect(vehicle?.ledger_entries).toBeUndefined()
  })

  it('WHEN SALES opens ?tab=margin THEN the reports fall back to the age tab; ADMIN keeps the margin tab', () => {
    expect(renderHook(() => useReportMarginAccess('margin')).result.current).toEqual({ canViewMargin: false, tab: 'age' })
    role.current = 'ADMIN'
    expect(renderHook(() => useReportMarginAccess('margin')).result.current).toEqual({ canViewMargin: true, tab: 'margin' })
  })

  it('removes the cost sort without the right and keeps every other sortable header', () => {
    const headers = [{ label: 'Alter', sortField: 'days_in_stock' }, { label: 'Kostenbasis', sortField: 'cost_basis' }]
    expect(withoutCostSort(headers, false)).toEqual([headers[0], { label: 'Kostenbasis', sortField: undefined }])
    expect(withoutCostSort(headers, true)).toBe(headers)
  })
})
