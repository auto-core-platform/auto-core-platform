import { MemoryRouter, useLocation } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VendorInvoicePage, VendorInvoiceRow, VendorPayables } from '@/api/vendor-payables'
import { VendorInvoicesTab, VendorPayablesSummary } from './vendor-invoices-tab'

const api = vi.hoisted(() => ({
  payables: vi.fn(),
  invoices: vi.fn(),
}))
vi.mock('@/api/vendor-payables', () => ({
  useVendorPayables: () => api.payables(),
  useVendorInvoices: (_id: string, params: unknown) => api.invoices(params),
}))

const row = (over: Partial<VendorInvoiceRow>): VendorInvoiceRow => ({
  id: 'i1',
  invoice_number: 'ER-2026-0001',
  vendor_invoice_number: 'X-1',
  status: 'POSTED',
  invoice_date: '2026-11-01T00:00:00.000Z',
  due_date: '2026-11-30T00:00:00.000Z',
  total_amount: '763.20',
  open_amount: '763.20',
  is_overdue: true,
  ...over,
})

const page = (data: VendorInvoiceRow[], pageCount = 1, sum = '763.20'): { data: VendorInvoicePage } => ({
  data: { data, meta: { total: data.length, page: 1, pageSize: 10, pageCount }, total_amount_sum: sum },
})

const NO_FILTER = { pageSize: 10, openOnly: false, search: '', from: '', to: '' }

function renderTab(url = '/vendors/v1?tab=invoices') {
  const location = { search: '' }
  function Probe() {
    location.search = useLocation().search
    return null
  }
  render(
    <MemoryRouter initialEntries={[url]}>
      <VendorInvoicesTab vendorId='v1' />
      <Probe />
    </MemoryRouter>,
  )
  return location
}

describe('VendorPayablesSummary (AUT-1841)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('shows open and overdue amount with counts', () => {
    const data: VendorPayables = { open_amount: '943.20', overdue_amount: '763.20', open_count: 3, overdue_count: 1, credit_amount: '0.00' }
    api.payables.mockReturnValue({ data, error: null })
    render(<VendorPayablesSummary vendorId='v1' />)
    expect(screen.getByTestId('vendor-payables-open').textContent).toContain('943,20')
    expect(screen.getByTestId('vendor-payables-overdue').textContent).toContain('763,20')
  })

  it('shows a supplier credit that exceeds the open bills as a credit balance (AUT-2779)', () => {
    const data: VendorPayables = { open_amount: '-25.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0, credit_amount: '25.00' }
    api.payables.mockReturnValue({ data, error: null })
    render(<VendorPayablesSummary vendorId='v1' />)
    expect(screen.getByTestId('vendor-payables-open').textContent).toContain('25,00')
    expect(screen.getByTestId('vendor-payables-open').textContent).not.toContain('-')
    expect(screen.getByTestId('vendor-payables-credit').textContent).toContain('25,00')
  })

  it('shows the empty state without open bills', () => {
    api.payables.mockReturnValue({
      data: { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 },
      error: null,
    })
    render(<VendorPayablesSummary vendorId='v1' />)
    expect(screen.getByTestId('vendor-payables-open').textContent).toBe('Keine offenen Verbindlichkeiten')
    expect(screen.queryByTestId('vendor-payables-overdue')).toBeNull()
  })

  it('shows the error', () => {
    api.payables.mockReturnValue({ data: undefined, error: new Error('boom') })
    render(<VendorPayablesSummary vendorId='v1' />)
    expect(screen.getByRole('alert').textContent).toMatch(/Fehler/)
  })
})

describe('VendorInvoicesTab (AUT-1841)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('shows due date, open amount and the overdue status', () => {
    api.invoices.mockReturnValue(page([row({}), row({ id: 'i2', invoice_number: 'ER-2', status: 'PAID', open_amount: '0.00', is_overdue: false })]))
    render(<MemoryRouter><VendorInvoicesTab vendorId='v1' /></MemoryRouter>)
    expect(screen.getByText('Überfällig').tagName).toBe('SPAN')
    expect(screen.getByText('Bezahlt').tagName).toBe('SPAN')
    expect(screen.getAllByText('30.11.2026')).toHaveLength(2)
    expect(screen.getByText('Fällig am').tagName).toBe('TH')
  })

  it('open-only filter requests posted bills and resets to page 1', () => {
    api.invoices.mockReturnValue(page([row({})], 3))
    render(<MemoryRouter><VendorInvoicesTab vendorId='v1' /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(api.invoices).toHaveBeenLastCalledWith({ ...NO_FILTER, page: 2 })
    fireEvent.click(screen.getByRole('button', { name: 'Nur offene' }))
    expect(api.invoices).toHaveBeenLastCalledWith({ ...NO_FILTER, page: 1, openOnly: true })
  })

  it('shows the empty state for the open-only filter', () => {
    api.invoices.mockReturnValue(page([]))
    render(<MemoryRouter><VendorInvoicesTab vendorId='v1' /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Nur offene' }))
    expect(screen.getByText('Keine offenen Rechnungen').tagName).toBe('TD')
  })

  it('restores page, number search, period and open-only from the address (AUT-3728)', () => {
    api.invoices.mockReturnValue(page([row({})], 5))
    renderTab('/vendors/v1?tab=invoices&page=3&q=4711&from=2026-03-01&to=2026-03-31&open=1')
    expect(api.invoices).toHaveBeenLastCalledWith({ page: 3, pageSize: 10, openOnly: true, search: '4711', from: '2026-03-01', to: '2026-03-31' })
    expect((screen.getByRole('searchbox', { name: 'Rechnungsnummer' }) as HTMLInputElement).value).toBe('4711')
    expect((screen.getByRole('textbox', { name: 'Von' }) as HTMLInputElement).value).toBe('01.03.2026')
    expect((screen.getByRole('textbox', { name: 'Bis' }) as HTMLInputElement).value).toBe('31.03.2026')
    expect(screen.getByText('Seite 3 von 5')).toBeTruthy()
  })

  it('writes search and period into the address and starts on page 1 (AUT-3728)', async () => {
    api.invoices.mockReturnValue(page([row({})], 5))
    const location = renderTab('/vendors/v1?tab=invoices&page=3')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechnungsnummer' }), { target: { value: ' 4711 ' } })
    await waitFor(() => expect(location.search).toBe('?tab=invoices&q=4711'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Von' }), { target: { value: '01.03.2026' } })
    await waitFor(() => expect(location.search).toBe('?tab=invoices&q=4711&from=2026-03-01'))
    expect(api.invoices).toHaveBeenLastCalledWith({ ...NO_FILTER, page: 1, search: '4711', from: '2026-03-01' })
  })

  it('shows the sum over all pages and links to the bill list filtered by this supplier (AUT-3728)', () => {
    api.invoices.mockReturnValue(page([row({})], 61, '457920.00'))
    renderTab()
    expect(screen.getByTestId('vendor-invoices-sum').textContent).toMatch(/Summe gebucht: .*457\.920,00/)
    expect(screen.getByRole('link', { name: 'Alle in Eingangsrechnungen öffnen' }).getAttribute('href')).toBe('/purchase-bills?filter_vendorId=v1')
  })

  it('says that nothing matches the search (AUT-3728)', () => {
    api.invoices.mockReturnValue(page([]))
    renderTab('/vendors/v1?q=nothing')
    expect(screen.getByText('Keine Treffer').tagName).toBe('TD')
  })

  it('goes back to the last page when the address points past it (AUT-3728)', async () => {
    api.invoices.mockReturnValue(page([], 2))
    const location = renderTab('/vendors/v1?tab=invoices&page=9')
    await waitFor(() => expect(location.search).toBe('?tab=invoices&page=2'))
  })

  it('shows only number, due date and amount on a phone, with status and open rest (AUT-3728)', () => {
    vi.stubGlobal('innerWidth', 375)
    api.invoices.mockReturnValue(page([row({ open_amount: '100.00' })]))
    renderTab()
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Rechnungs-Nr.', 'Fällig am', 'Gesamt'])
    expect(screen.getByText('Überfällig')).toBeTruthy()
    expect(screen.getByText(/100,00/)).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('shows the load error', () => {
    api.invoices.mockReturnValue({ data: undefined, error: new Error('nope') })
    render(<MemoryRouter><VendorInvoicesTab vendorId='v1' /></MemoryRouter>)
    expect(screen.getByRole('alert').textContent).toMatch(/Fehler/)
  })
})
