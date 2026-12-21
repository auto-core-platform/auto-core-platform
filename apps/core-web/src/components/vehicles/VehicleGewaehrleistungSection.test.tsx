import { describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render as rtlRender, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach } from 'vitest'
import deEnums from '../../../../../locales/de/enums.json'
import { VehicleGewaehrleistungSection } from './VehicleGewaehrleistungSection'
import type { VehicleSale } from '@/api/vehicle-stock'

const activeBadgeLabel = deEnums.status.GEWAEHRLEISTUNG_ACTIVE
const expiringBadgeLabel = deEnums.status.GEWAEHRLEISTUNG_EXPIRING_SOON

const sale = (overrides: Partial<VehicleSale>) => ({
  id: 'sale-1', sale_number: 'VS-1', status: 'INVOICED', vehicle_id: 'vehicle-1', customer_id: 'customer-1', sale_price: 12000,
  ...overrides,
}) as VehicleSale

const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>)

afterEach(cleanup)

describe('VehicleGewaehrleistungSection', () => {
  it('AUT-2946: WHEN the only sale was reversed THEN no running warranty is shown', () => {
    const { container } = render(<VehicleGewaehrleistungSection sales={[sale({
      status: 'REVERSED',
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2028-10-08',
      presumption_ends_on: '2027-10-08',
    })]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders the B2B contract label in German without consumer deadlines', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({ buyer_is_consumer: false })]} />)
    expect(screen.getByText('B2B – Gewährleistung laut Vertrag')).toBeInTheDocument()
    expect(screen.queryByText(/Basisfrist bis/)).not.toBeInTheDocument()
    expect(screen.queryByText(activeBadgeLabel)).not.toBeInTheDocument()
  })

  it('shows both calculated consumer deadlines and the repair extension limitation', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2028-10-08',
      presumption_ends_on: '2027-10-08',
      gewaehrleistung_status: 'ACTIVE',
    })]} />)
    expect(screen.getByText('Basisfrist bis 08.10.2028')).toBeInTheDocument()
    expect(screen.getByText('Vermutungsfrist bis 08.10.2027')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Hinweis zu Verlängerungen anzeigen' }))
    expect(screen.getByText('Verlängerungen durch Reparaturen werden nicht erfasst.')).toBeInTheDocument()
  })

  it('shows the Aktiv badge for a Basisfrist that is still running', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2028-10-08',
      presumption_ends_on: '2027-10-08',
      gewaehrleistung_status: 'ACTIVE',
    })]} />)
    expect(screen.getByText(activeBadgeLabel)).toBeInTheDocument()
    expect(screen.queryByText('Abgelaufen')).not.toBeInTheDocument()
  })

  it('shows the Läuft bald ab badge when the Basisfrist is due within the window', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2026-11-01',
      presumption_ends_on: '2025-11-01',
      gewaehrleistung_status: 'EXPIRING_SOON',
      presumption_ends_on_expired: true,
    })]} />)
    expect(screen.getByText(expiringBadgeLabel)).toBeInTheDocument()
  })

  it('marks an expired Basisfrist and an expired Vermutungsfrist, next to their dates', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2026-10-01',
      presumption_ends_on: '2025-10-01',
      gewaehrleistung_status: 'EXPIRED',
      gewaehrleistung_ends_on_expired: true,
      presumption_ends_on_expired: true,
    })]} />)

    expect(within(screen.getByText('Basisfrist bis 01.10.2026')).getByText('Abgelaufen')).toBeInTheDocument()
    expect(within(screen.getByText('Vermutungsfrist bis 01.10.2025')).getByText('Abgelaufen')).toBeInTheDocument()
    expect(screen.getByText(deEnums.status.GEWAEHRLEISTUNG_EXPIRED)).toBeInTheDocument()
    expect(screen.getAllByText('Abgelaufen')).toHaveLength(2)
  })

  it('marks only the expired Vermutungsfrist while the Basisfrist is still active', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2028-10-08',
      presumption_ends_on: '2027-10-08',
      gewaehrleistung_status: 'ACTIVE',
      gewaehrleistung_ends_on_expired: false,
      presumption_ends_on_expired: true,
    })]} />)

    expect(screen.getByText(activeBadgeLabel)).toBeInTheDocument()
    expect(within(screen.getByText('Vermutungsfrist bis 08.10.2027')).getByText('Abgelaufen')).toBeInTheDocument()
    expect(screen.getAllByText('Abgelaufen')).toHaveLength(1)
  })

  it('shows legacy rows with missing buyer and snapshot facts as unknown', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: null,
      gewaehrleistung_ends_on: null,
      presumption_ends_on: null,
    })]} />)

    expect(screen.getByText('Gewährleistungsdaten unbekannt.')).toBeInTheDocument()
    expect(screen.queryByText(/Basisfrist bis/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Vermutungsfrist bis/)).not.toBeInTheDocument()
  })

  it('shows consumer rows with missing snapshot dates as unknown and no badge', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: null,
      presumption_ends_on: null,
    })]} />)

    expect(screen.getByText('Gewährleistungsdaten unbekannt.')).toBeInTheDocument()
    expect(screen.queryByText(/Basisfrist bis/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Vermutungsfrist bis/)).not.toBeInTheDocument()
    expect(screen.queryByText(activeBadgeLabel)).not.toBeInTheDocument()
  })

  // Regression guard (AUT-1112): empty Gewährleistung section has no sentence.
  // Regression guard (AUT-2488): no card with only a title and info icon.
  it('renders no card at all when there is no completed sale', () => {
    const { container } = render(<VehicleGewaehrleistungSection sales={[]} />)

    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByRole('heading', { name: 'Gewährleistung' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hinweis zu Verlängerungen anzeigen' })).not.toBeInTheDocument()
  })

  it('renders no card when the only sale is still a draft', () => {
    const { container } = render(<VehicleGewaehrleistungSection sales={[sale({ status: 'DRAFT' })]} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('links to the sale and invoice and shows an agreed shortening', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2027-10-08',
      presumption_ends_on: '2027-10-08',
      gewaehrleistung_shortened_negotiated: true,
      invoice: { id: 'inv-1', invoice_number: 'RE-2026-0010', tax_mode: 'MARGIN' },
    })]} />)
    expect(screen.getByRole('link', { name: 'Verkauf VS-1' })).toHaveAttribute('href', '/vehicle-stock/sales/sale-1')
    expect(screen.getByRole('link', { name: 'Rechnung RE-2026-0010' })).toHaveAttribute('href', '/sales/invoices/inv-1')
    expect(screen.getByText('Verkürzt auf 1 Jahr (vereinbart)')).toBeInTheDocument()
  })

  it('omits the invoice link and the shortening when absent', () => {
    render(<VehicleGewaehrleistungSection sales={[sale({ buyer_is_consumer: false })]} />)
    expect(screen.getByRole('link', { name: 'Verkauf VS-1' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Rechnung/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Verkürzt/)).not.toBeInTheDocument()
  })

  it.each([[1, 'Garantie 1 Monat'], [12, 'Garantie 12 Monate']])('shows the Garantie term for %i months', (months, text) => {
    render(<VehicleGewaehrleistungSection sales={[sale({
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: '2027-10-08',
      presumption_ends_on: '2027-10-08',
      garantie_months: months,
    })]} />)
    expect(screen.getByText(text)).toBeInTheDocument()
  })
})
