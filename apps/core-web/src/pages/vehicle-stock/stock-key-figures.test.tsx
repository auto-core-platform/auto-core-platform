import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { hasListingEligibility, listingPrice, originPurchase, StockKeyFigures, StockOriginPanel, stockDays, stockMargin } from './stock-key-figures'

const listing = vi.hoisted(() => ({ value: { data: null as unknown, isLoading: false, isError: false } }))
const history = vi.hoisted(() => ({ value: { data: [] as object[], isError: false } }))
vi.mock('@/api/vehicle-listing', () => ({
  useVehicleListing: () => listing.value,
  useVehicleListingPriceHistory: () => history.value,
}))

const vehicle = {
  id: 'veh-1', make: 'Volvo', model: 'V60', year: 2021, vin: 'YV1', stock_status: 'IN_STOCK',
  inventory_role: 'USED', plate: 'W-12345X', cost_basis: '20000.00', location: { id: 'l1', name: 'Vehicle Lot' },
  stock_received_at: '2026-01-01T10:00:00.000Z',
  purchases: [{ id: 'p1', purchase_number: 'VP-1', status: 'RECEIVED' }],
} as unknown as VehicleStockDetail

function renderFigures(v = vehicle) {
  return render(<MemoryRouter><StockKeyFigures vehicle={v} vehicleId="veh-1" /></MemoryRouter>)
}

afterEach(() => {
  cleanup()
  listing.value = { data: null, isLoading: false, isError: false }
  history.value = { data: [], isError: false }
})

describe('stock key figures (AUT-1697)', () => {
  it('computes days across Vienna days and margin', () => {
    expect(stockDays('2026-01-01T10:00:00.000Z', new Date('2026-01-03T09:00:00.000Z'))).toBe(2)
    // 23:30 UTC is already the next day in Vienna
    expect(stockDays('2026-01-01T23:30:00.000Z', new Date('2026-01-02T08:00:00.000Z'))).toBe(0)
    expect(stockDays(null)).toBeNull()
    expect(stockMargin(24990, '20000.00')).toBe(4990)
    expect(stockMargin(null, '1')).toBeNull()
    expect(listingPrice('24990.00')).toBe(24990)
    expect(listingPrice(null)).toBeNull()
    expect(listingPrice('x')).toBeNull()
  })

  it('WHEN the listing has a price THEN price, days with date, margin, location, plate and kind show without a page change', () => {
    listing.value = { data: { price_display: { price_gross_eur: '24990.00' } }, isLoading: false, isError: false }
    renderFigures()
    expect(screen.getByTestId('stock-figure-price')).toHaveTextContent(/24\.990/)
    expect(screen.getByTestId('stock-figure-days')).toHaveTextContent(/Tage?/)
    expect(screen.getByTestId('stock-figure-days')).toHaveTextContent(/seit 01\.01\.2026/)
    expect(screen.getByTestId('stock-figure-margin')).toHaveTextContent(/4\.990/)
    expect(screen.getByTestId('stock-figure-location')).toHaveTextContent('Vehicle Lot')
    expect(screen.getByTestId('stock-figure-plate')).toHaveTextContent('W-12345X')
    expect(screen.getByTestId('stock-figure-kind')).toHaveTextContent(deVehicleStock.stockDetail.kindValues.USED)
  })

  it('WHEN no listing price or received date exists THEN empty states link to the listing', () => {
    renderFigures({ ...vehicle, stock_received_at: null, plate: null, location: null } as unknown as VehicleStockDetail)
    expect(screen.getByRole('link', { name: deVehicleStock.stockDetail.setPrice })).toHaveAttribute('href', '/vehicle-stock/veh-1/listing')
    expect(screen.getByTestId('stock-figure-days')).toHaveTextContent(deVehicleStock.stockDetail.noReceivedAt)
    expect(screen.getByTestId('stock-figure-margin')).toHaveTextContent('–')
    expect(screen.getByTestId('stock-figure-plate')).toHaveTextContent(deVehicleStock.stockDetail.noPlate)
    expect(screen.getByTestId('stock-figure-location')).toHaveTextContent(deVehicleStock.stockDetail.noLocation)
  })

  it('WHEN the listing is still loading THEN the price shows a dash, never an ellipsis', () => {
    listing.value = { data: null, isLoading: true, isError: false }
    renderFigures()
    expect(screen.getByTestId('stock-figure-price')).toHaveTextContent('–')
    expect(screen.getByTestId('stock-figure-price')).not.toHaveTextContent('…')
  })

  it('WHEN no purchase is received or the vehicle is not used THEN no listing is requested and no link shows', () => {
    expect(hasListingEligibility(vehicle)).toBe(true)
    expect(hasListingEligibility({ ...vehicle, purchases: [] } as unknown as VehicleStockDetail)).toBe(false)
    expect(hasListingEligibility({ ...vehicle, inventory_role: 'NEW' } as unknown as VehicleStockDetail)).toBe(false)
    renderFigures({ ...vehicle, purchases: [] } as unknown as VehicleStockDetail)
    expect(screen.getByTestId('stock-figure-price')).toHaveTextContent('–')
    expect(screen.queryByRole('link', { name: deVehicleStock.stockDetail.setPrice })).toBeNull()
  })

  it('WHEN the listing fails to load THEN an error text replaces the price', () => {
    listing.value = { data: null, isLoading: false, isError: true }
    renderFigures()
    expect(screen.getByTestId('stock-figure-price')).toHaveTextContent(deVehicleStock.stockDetail.listingLoadFailed)
  })
})

describe('price history on the stock car (AUT-3594)', () => {
  const changes = [
    { changed_at: '2026-01-20T10:00:00.000Z', changed_by_name: 'Berta Beispiel', old_price_gross_eur: '15990.00', new_price_gross_eur: '14990.00' },
    { changed_at: '2026-01-02T10:00:00.000Z', changed_by_name: 'Anton Muster', old_price_gross_eur: '16990.00', new_price_gross_eur: '15990.00' },
  ]
  const keyFigures = () => screen.getByRole('region', { name: deVehicleStock.stockDetail.keyFigures })

  it('WHEN the price changed THEN the key figures show since when, by whom and the old and new prices', () => {
    listing.value = { data: { price_display: { price_gross_eur: '14990.00' } }, isLoading: false, isError: false }
    history.value = { data: changes, isError: false }
    renderFigures()
    expect(within(keyFigures()).getByText('Preis zuletzt geändert am 20.01.2026 von Berta Beispiel')).toBeInTheDocument()
    const rows = within(keyFigures()).getAllByRole('listitem', { hidden: true })
    expect(rows[0]).toHaveTextContent(/15\.990,00 → .*14\.990,00.*Berta Beispiel/)
    expect(rows[1]).toHaveTextContent(/16\.990,00 → .*15\.990,00.*Anton Muster/)
  })

  it('WHEN there is no listing THEN no history shows', () => {
    history.value = { data: changes, isError: false }
    renderFigures()
    expect(within(keyFigures()).queryByTestId('listing-price-history')).not.toBeInTheDocument()
  })
})

describe('stock origin panel (AUT-1697)', () => {
  const purchases = [
    { id: 'p-cancel', purchase_number: 'VP-0', status: 'CANCELLED', vendor: null, customer: null },
    { id: 'p1', purchase_number: 'VP-1', status: 'RECEIVED', vendor: { id: 'v1', name: 'Autohaus Muster' }, customer: null },
  ] as VehicleStockDetail['purchases']

  it('WHEN a received purchase exists THEN purchase document and vendor are links', () => {
    render(<MemoryRouter><StockOriginPanel purchases={purchases} /></MemoryRouter>)
    const origin = screen.getByTestId('stock-origin')
    expect(within(origin).getByRole('link', { name: 'VP-1' })).toHaveAttribute('href', '/vehicle-stock/purchases/p1')
    expect(within(origin).getByRole('link', { name: 'Autohaus Muster' })).toHaveAttribute('href', '/vendors/v1')
  })

  it('WHEN the seller is a customer THEN the customer is linked', () => {
    const p = [{ id: 'p2', purchase_number: 'VP-2', status: 'RECEIVED', vendor: null, customer: { id: 'c1', first_name: 'Pilot', last_name: 'Customer' } }] as VehicleStockDetail['purchases']
    render(<MemoryRouter><StockOriginPanel purchases={p} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Pilot Customer' })).toHaveAttribute('href', '/customers/c1')
  })

  it('WHEN there is no purchase THEN the empty text shows', () => {
    expect(originPurchase([])).toBeNull()
    render(<MemoryRouter><StockOriginPanel purchases={[]} /></MemoryRouter>)
    expect(screen.getByTestId('stock-origin')).toHaveTextContent(deVehicleStock.stockDetail.noOrigin)
  })
})
