import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehicleSoldSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { createVehicleStockDetailActions } from '@/features/actions/vehicle-stock-actions'
import { i18n } from '@/lib/i18n'
import { deVehicleStock } from '@/test/de-vehicleStock'
import enVehicleStock from '../../../../../locales/en/vehicleStock.json'
import { SoldStockDetail } from './sold-stock-detail'

let role: 'ADMIN' | 'SALES' | 'TECH' = 'ADMIN'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))
vi.mock('@/components/vehicles/VehicleNoticeBanner', () => ({ VehicleNoticeBanner: () => null }))
vi.mock('@/features/vehicle-stock/photos/VehiclePhotoPanel', () => ({ VehiclePhotoPanel: () => null }))
vi.mock('./NovaStatusPanel', () => ({ NovaStatusPanel: () => null }))
vi.mock('./test-drive/TestDrivePanel', () => ({ TestDrivePanel: ({ vehicleId }: { vehicleId: string }) => <p>test drives of {vehicleId}</p> }))
vi.mock('@/components/CapabilityGate', () => ({ CapabilityGate: () => null }))

const sale: VehicleSoldSale = {
  id: 'sale-1', sale_number: 'VS-1', sold_on: '2026-01-20T10:00:00.000Z', buyer_name: 'Susi Sorglos',
  sale_price: '24000.00', days_to_sell: 41, cost_basis_snapshot: '15000.00', gross_margin_eur: '5000.00',
  invoice: { id: 'inv-1', invoice_number: 'RE-1' },
}
const vehicle = {
  id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, vin: 'VIN1', plate: null, inventory_role: 'CUSTOMER',
  stock_status: null, purchases: [], sales: [], workshop_orders: [],
  mileage: 21800, color: 'Schwarz', key_number: 'K-17', registration_certificate_no: 'ZB-4711',
} as unknown as VehicleStockDetail

function renderSold(overrides: Partial<VehicleSoldSale> = {}, record: VehicleStockDetail = vehicle) {
  const t = i18n.getFixedT(i18n.language, 'vehicleStock')
  render(
    <MemoryRouter>
      <SoldStockDetail
        vehicle={record}
        sale={{ ...sale, ...overrides }}
        back={createVehicleStockDetailActions(t).back}
        runContext={{ navigate: vi.fn(), startPrep: vi.fn() }}
      />
    </MemoryRouter>,
  )
}

describe('SoldStockDetail (AUT-3598)', () => {
  afterEach(async () => {
    cleanup()
    role = 'ADMIN'
    await i18n.changeLanguage('de')
  })

  it('WHEN the car is sold THEN status, date, buyer and the three links show', () => {
    renderSold()

    const notice = screen.getByTestId('stock-sold-notice')
    expect(notice).toHaveTextContent('Verkauft am 20.01.2026 an Susi Sorglos')
    expect(within(notice).getByRole('link', { name: 'Verkauf VS-1' })).toHaveAttribute('href', '/vehicle-stock/sales/sale-1')
    expect(within(notice).getByRole('link', { name: 'Rechnung RE-1' })).toHaveAttribute('href', '/sales/invoices/inv-1')
    expect(within(notice).getByRole('link', { name: deVehicleStock.stockDetail.sold.vehicleFile })).toHaveAttribute('href', '/vehicles/veh-1')
    expect(screen.getByText('Verkauft', { exact: true })).toBeInTheDocument()
    expect(screen.getByText('test drives of veh-1')).toBeInTheDocument()
  })

  it('WHEN a draft stayed open on the sold car THEN it is still named and linked, without offering another', () => {
    renderSold({}, { ...vehicle, sales: [{ id: 'sale-2', sale_number: 'VS-2', status: 'DRAFT', customer: null }] })

    const drafts = screen.getByTestId('stock-open-sale-drafts')
    expect(within(drafts).getAllByRole('link')).toHaveLength(1)
    expect(within(drafts).getByRole('link')).toHaveAttribute('href', '/vehicle-stock/sales/sale-2')
  })

  it('WHEN the car is sold THEN price, days until the sale and gross profit show and no stock action is offered', () => {
    renderSold()

    expect(screen.getByTestId('stock-figure-price')).toHaveTextContent(/24\.000/)
    expect(screen.getByTestId('stock-figure-days')).toHaveTextContent(`41 Tage${deVehicleStock.stockDetail.sold.untilSale}`)
    expect(screen.getByTestId('stock-figure-margin')).toHaveTextContent(/5\.000/)
    expect(screen.queryByText(deVehicleStock.stockDetail.noReceivedAt)).toBeNull()
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      deVehicleStock.stockDetail.backAria,
    ])
  })

  it('WHEN the car is sold THEN mileage, colour, key number and ZB I number show read-only', () => {
    renderSold()

    const data = screen.getByTestId('stock-sold-data')
    for (const value of ['21.800 km', 'Schwarz', 'K-17', 'ZB-4711']) {
      expect(data).toHaveTextContent(value)
    }
    fireEvent.click(within(data).getByText('Schwarz'))
    expect(within(data).queryByRole('textbox')).toBeNull()
    expect(within(data).queryByRole('button')).toBeNull()
  })

  it('WHEN the API omits cost THEN neither cost nor gross profit shows but the price stays', () => {
    role = 'SALES'
    renderSold({ cost_basis_snapshot: undefined, gross_margin_eur: undefined })

    expect(screen.queryByTestId('stock-figure-cost')).toBeNull()
    expect(screen.queryByTestId('stock-figure-margin')).toBeNull()
    expect(screen.getByTestId('stock-figure-price')).toHaveTextContent(/24\.000/)
  })

  it('WHEN a role may not read sales, invoices or vehicles THEN no dead link shows', () => {
    role = 'TECH'
    renderSold()

    expect(within(screen.getByTestId('stock-sold-notice')).queryByRole('link')).toBeNull()
  })

  it('WHEN no days, buyer or cost were recorded THEN placeholders show', () => {
    renderSold({ days_to_sell: null, buyer_name: null, cost_basis_snapshot: null, gross_margin_eur: null })

    expect(screen.getByTestId('stock-sold-notice')).toHaveTextContent('an –')
    expect(screen.getByTestId('stock-figure-days')).toHaveTextContent('–')
    expect(screen.getByTestId('stock-figure-margin')).toHaveTextContent('–')
  })

  it('WHEN the language is English THEN the sold line reads in English', async () => {
    i18n.addResourceBundle('en', 'vehicleStock', enVehicleStock, true, true)
    await i18n.changeLanguage('en')
    renderSold()

    expect(screen.getByTestId('stock-sold-notice')).toHaveTextContent(/Sold on .* to Susi Sorglos/)
    expect(screen.getByRole('link', { name: enVehicleStock.stockDetail.sold.vehicleFile })).toBeInTheDocument()
  })
})
