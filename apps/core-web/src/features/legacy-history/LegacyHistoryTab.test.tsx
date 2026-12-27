import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deCommon from '../../../../../locales/de/common.json'
import { accessForRole } from '@/access/test-access'
import { LegacyHistoryTab } from './LegacyHistoryTab'

const fetchMock = vi.fn()
vi.mock('@/api/api-error', () => ({
  fetchJsonWithAuth: (...args: unknown[]) => fetchMock(...args),
}))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole('SALES'),
}))

const summary = (id: string, docNo: string) => ({
  id,
  doc_type: 'INVOICE',
  origin: 'PRIOR_SYSTEM',
  doc_no: docNo,
  doc_date: '2019-09-30',
  customer_id: 'c1',
  gross_total: '12.00',
})

const detail = {
  ...summary('d1', 'OLD-001'),
  has_pdf: false,
  retain_until: '2026-12-31',
  legal_hold: false,
  summary_text: null,
  jobs: [
    {
      job_no: 'J1',
      job_text: null,
      cost_bearer: null,
      lines: [
        {
          line_no: 1,
          line_type: 'LABOR',
          code: 'OP1',
          description: 'Labor',
          quantity: '1.000',
          unit: 'h',
          net: '100.00',
        },
      ],
    },
  ],
}

function Location() {
  const location = useLocation()
  return <span data-testid='location'>{`${location.pathname}${location.search}`}</span>
}

function renderTab(initialEntry = '/customers/c1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LegacyHistoryTab scope={{ customerId: 'c1' }} />
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  fetchMock.mockReset()
})

describe('LegacyHistoryTab', () => {
  it('shows a negative invoice with minus and a negative credit memo without in list and detail', async () => {
    const invoice = { ...summary('d1', 'OLD-001'), gross_total: '-120.00' }
    const memo = { ...summary('d2', 'OLD-002'), doc_type: 'CREDIT_MEMO', gross_total: '-45.00' }
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('/api/legacy-documents/d1') ? { ...detail, ...invoice } : { data: [invoice, memo], next_cursor: null },
      ),
    )
    renderTab()
    const row = await screen.findByRole('button', { name: /OLD-001/ })
    expect(row).toHaveTextContent(/-€\s120,00/)
    expect(screen.getByRole('button', { name: /OLD-002/ })).toHaveTextContent('45,00')
    expect(screen.getByRole('button', { name: /OLD-002/ })).not.toHaveTextContent(/-€\s45,00/)
    fireEvent.click(row)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(await screen.findByText(/· 1 h/)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent(/-€\s120,00/)
  })

  it('follows next_cursor with a load-more control instead of stopping at one page', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('cursor=abc')
          ? { data: [summary('d2', 'OLD-002')], next_cursor: null }
          : { data: [summary('d1', 'OLD-001')], next_cursor: 'abc' },
      ),
    )
    renderTab()
    expect(await screen.findByText('OLD-001')).toBeInTheDocument()
    expect(screen.queryByText('OLD-002')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deCommon.legacyHistory.loadMore }))

    expect(await screen.findByText('OLD-002')).toBeInTheDocument()
    expect(screen.getByText('OLD-001')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deCommon.legacyHistory.loadMore })).not.toBeInTheDocument()
  })

  it('shows quantities in the German format and opens the correction from ?action=', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('/api/legacy-documents/d1') ? detail : { data: [summary('d1', 'OLD-001')], next_cursor: null },
      ),
    )
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: /OLD-001/ }))
    expect(await screen.findByText(/· 1 h/)).toBeInTheDocument()
    expect(screen.queryByText(/1\.000/)).not.toBeInTheDocument()
    cleanup()

    renderTab('/customers/c1?action=legacyDocument.createCorrection')
    fireEvent.click(await screen.findByRole('button', { name: /OLD-001/ }))
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/sales-orders/new?legacyDocNo=OLD-001&customerId=c1'),
    )
  })

  it.each([
    ['2019-10-14', '14.10.2019'],
    [null, null],
  ])('shows the due date %j only when the document has one (AUT-4370)', async (dueDate, shown) => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('/api/legacy-documents/d1')
          ? { ...detail, due_date: dueDate }
          : { data: [summary('d1', 'OLD-001')], next_cursor: null },
      ),
    )
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: /OLD-001/ }))
    await screen.findByText(/· 1 h/)
    if (shown) {
      expect(screen.getByText(deCommon.legacyHistory.dueDate).nextElementSibling).toHaveTextContent(shown)
    } else {
      expect(screen.queryByText(deCommon.legacyHistory.dueDate)).not.toBeInTheDocument()
    }
  })

  it('opens the corrected invoice and back from "credited by" (AUT-4371)', async () => {
    const memo = {
      ...detail,
      id: 'd2',
      doc_no: 'CM-001',
      doc_type: 'CREDIT_MEMO',
      corrected_doc_no: 'OLD-001',
      corrected_document: { id: 'd1', doc_no: 'OLD-001' },
      credited_by: [],
    }
    const invoice = { ...detail, credited_by: [{ id: 'd2', doc_no: 'CM-001' }] }
    fetchMock.mockImplementation((url: string) => {
      if (url.includes('/api/legacy-documents/d1')) return Promise.resolve(invoice)
      if (url.includes('/api/legacy-documents/d2')) return Promise.resolve(memo)
      return Promise.resolve({ data: [summary('d2', 'CM-001')], next_cursor: null })
    })
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: /CM-001/ }))
    expect(await screen.findByText(deCommon.legacyHistory.corrects)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Altbeleg OLD-001 öffnen' }))
    expect(await screen.findByText(deCommon.legacyHistory.creditedBy)).toBeInTheDocument()
    expect(screen.queryByText(deCommon.legacyHistory.corrects)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Altbeleg CM-001 öffnen' }))
    expect(await screen.findByText(deCommon.legacyHistory.corrects)).toBeInTheDocument()
  })

  it('shows an unknown corrected number as text, without a link (AUT-4371)', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('/api/legacy-documents/d1')
          ? { ...detail, corrected_doc_no: 'NOPE-9', corrected_document: null, credited_by: [] }
          : { data: [summary('d1', 'OLD-001')], next_cursor: null },
      ),
    )
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: /OLD-001/ }))
    expect(await screen.findByText('NOPE-9')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /NOPE-9/ })).not.toBeInTheDocument()
    expect(screen.queryByText(deCommon.legacyHistory.creditedBy)).not.toBeInTheDocument()
  })
})

describe('LegacyHistoryTab owner description (AUT-3638)', () => {
  it('shows the note and replaces the amount of a row', async () => {
    fetchMock.mockResolvedValue({ data: [summary('d1', 'OLD-001')], next_cursor: null })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <LegacyHistoryTab scope={{ vehicleId: 'v1' }} describeOwner={(doc) => ({ note: <span>Owner {doc.customer_id}</span>, total: 'hidden' })} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const row = await screen.findByRole('button', { name: /OLD-001/ })
    expect(row).toHaveTextContent('Owner c1')
    expect(row).toHaveTextContent('hidden')
    expect(row).not.toHaveTextContent('12,00')
  })
})
