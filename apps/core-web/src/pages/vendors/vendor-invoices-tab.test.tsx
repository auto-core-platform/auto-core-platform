import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

const page = (data: VendorInvoiceRow[], pageCount = 1): { data: VendorInvoicePage } => ({
  data: { data, meta: { total: data.length, page: 1, pageSize: 10, pageCount } },
})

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
    expect(api.invoices).toHaveBeenLastCalledWith({ page: 2, pageSize: 10, openOnly: false })
    fireEvent.click(screen.getByRole('button', { name: 'Nur offene' }))
    expect(api.invoices).toHaveBeenLastCalledWith({ page: 1, pageSize: 10, openOnly: true })
  })

  it('shows the empty state for the open-only filter', () => {
    api.invoices.mockReturnValue(page([]))
    render(<MemoryRouter><VendorInvoicesTab vendorId='v1' /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Nur offene' }))
    expect(screen.getByText('Keine offenen Rechnungen').tagName).toBe('TD')
  })

  it('shows the load error', () => {
    api.invoices.mockReturnValue({ data: undefined, error: new Error('nope') })
    render(<MemoryRouter><VendorInvoicesTab vendorId='v1' /></MemoryRouter>)
    expect(screen.getByRole('alert').textContent).toMatch(/Fehler/)
  })
})
