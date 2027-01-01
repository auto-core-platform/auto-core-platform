import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { toast } from 'sonner'

import { fetchWithAuth } from '@/api/client'
import commonDe from '../../../../../locales/de/common.json'
import errorsDe from '../../../../../locales/de/errors.json'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import InvoiceDraftEditPage from './InvoiceDraftEditPage'

registerGermanUiForTests()

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/lib/firebase', () => ({ firebaseAuth: { currentUser: null }, firebaseConfigMissing: false }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

type Held = { url: string; method: string; body: unknown; respond: (status: number, body?: unknown) => void }

const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

const invoice = {
  id: 'inv-1',
  updatedAt: '2026-09-21T10:00:00.000Z',
  status: 'DRAFT',
  draft_number: 'RE-D-14',
  sales_order_id: 'so-1',
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '10',
  total_tax: '2',
  total_gross: '12',
  notes: null,
  internal_notes: 'Alt',
  items: [{ id: 'line-1', description: 'Brake pads', quantity: '1', unit_price: '10', tax_rate: '20', line_total: '12' }],
}

let held: Held[] = []
let patches: unknown[] = []
let currentInvoice = invoice

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

function renderDraft() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/sales/invoices/inv-1/edit']}>
        <Routes>
          <Route path="/sales/invoices/:id/edit" element={<InvoiceDraftEditPage />} />
          <Route path="/sales/invoices/:id" element={<p>issued-invoice</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear()
  held = []
  patches = []
  currentInvoice = { ...invoice, items: [{ ...invoice.items[0] }] }
  vi.mocked(fetchWithAuth).mockImplementation((url, init) => {
    const path = String(url)
    const method = init?.method ?? 'GET'
    if (method === 'GET' && path === '/api/sales/invoices/inv-1') return Promise.resolve(http(200, currentInvoice))
    if (method === 'GET' && path === '/api/sales-orders/so-1') {
      return Promise.resolve(http(200, { id: 'so-1', status: 'DRAFT', customer: invoice.customer, items: [] }))
    }
    if (method === 'PATCH' && path === '/api/sales/invoices/inv-1') {
      patches.push(init?.body ? JSON.parse(String(init.body)) : null)
      return new Promise<Response>((resolve) => {
        held.push({
          url: path,
          method,
          body: init?.body ? JSON.parse(String(init.body)) : null,
          respond: (status, body = {}) => resolve(http(status, body) as Response),
        })
      })
    }
    if (method === 'PUT' && path === '/api/sales/invoices/inv-1/finalize') {
      return new Promise<Response>((resolve) => {
        held.push({
          url: path,
          method,
          body: null,
          respond: (status, body = {}) => resolve(http(status, body) as Response),
        })
      })
    }
    return Promise.resolve(http(200, { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } }))
  })
})

async function openNote() {
  renderDraft()
  const note = await screen.findByText('Alt')
  fireEvent.click(note)
  const field = screen.getByRole('textbox', { name: deSales.invoices.draft.internalNotesAria })
  fireEvent.change(field, { target: { value: 'Neu' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  await settle()
}

describe('Invoice draft interaction (AUT-896)', () => {
  it('keeps the finalize label pending until the server issues the invoice', async () => {
    renderDraft()
    const issue = await screen.findByRole('button', { name: deSales.invoices.draft.finalize })
    await waitFor(() => expect(issue).toBeEnabled())
    fireEvent.click(issue)
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }))
    await waitFor(() => expect(held.some((request) => request.method === 'PATCH')).toBe(true))
    held.find((request) => request.method === 'PATCH')?.respond(200, currentInvoice)
    await waitFor(() => expect(held.some((request) => request.method === 'PUT')).toBe(true))

    const confirm = within(screen.getByRole('alertdialog')).getByRole('button', { name: /Rechnung ausstellen/ })
    expect(confirm).toHaveAttribute('aria-busy', 'true')
    expect(confirm).toBeDisabled()
    expect(screen.getByRole('heading', { level: 1, name: 'RE-D-14', hidden: true })).toBeInTheDocument()
    expect(screen.queryByText('issued-invoice')).not.toBeInTheDocument()
    expect(held.filter((request) => request.method === 'PUT')).toHaveLength(1)
  })

  it('AUT-2541: edits the customer-visible remark separately from the internal note, capped at 500 chars', async () => {
    renderDraft()
    fireEvent.click(await screen.findByText(deSales.invoices.draft.customerNoteEmpty))
    const field = screen.getByRole('textbox', { name: deSales.invoices.draft.customerNoteAria })
    expect(field).toHaveAttribute('maxlength', '500')
    fireEvent.change(field, { target: { value: 'Bitte Rechnung beachten' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await settle()
    expect(await screen.findByText('Bitte Rechnung beachten')).toBeInTheDocument()
    expect(screen.getByText('Alt')).toBeInTheDocument()
    expect(patches[0]).toMatchObject({ notes: 'Bitte Rechnung beachten' })
  })

  it('shows the new note before the server responds and restores it with an error marker', async () => {
    await openNote()
    expect(screen.getByText('Neu')).toBeInTheDocument()

    held.find((request) => request.method === 'PATCH')?.respond(500, { message: 'down' })
    await waitFor(() => expect(screen.getByText('Alt')).toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveTextContent(deSales.invoices.draft.internalNotesFailed)
    expect(patches).toHaveLength(1)
  })

  it('shows the current server note after a 409 and does not replay the write', async () => {
    await openNote()
    currentInvoice = { ...currentInvoice, internal_notes: 'Serverstand' }
    held.find((request) => request.method === 'PATCH')?.respond(409, { message: 'stale' })
    await settle()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Konflikt: Serverstand'))

    expect(patches).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /erneut/i })).not.toBeInTheDocument()
  })

  it('shows the permission error for a 403 and keeps the previous note', async () => {
    await openNote()
    held.find((request) => request.method === 'PATCH')?.respond(403, { message: 'Geheim' })
    await settle()

    await waitFor(() => expect(screen.getByText('Alt')).toBeInTheDocument())
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(errorsDe.codes.HTTP_403)
    expect(screen.queryByText('Geheim')).not.toBeInTheDocument()
  })

  it('AUT-3323: WHEN the draft is reloaded after a version conflict THEN it shows what the server has, and the waiting change is neither sent nor reported', async () => {
    const { unmount } = renderDraft()
    await screen.findByText('Alt')
    const price = () => document.querySelector<HTMLInputElement>('input[id$="-price"]')!
    fireEvent.change(price(), { target: { value: '11' } })
    await waitFor(() => expect(held).toHaveLength(1), { timeout: 3000 })
    fireEvent.change(price(), { target: { value: '12' } })

    held[0].respond(409, { code: 'INVOICE_DRAFT_VERSION_STALE', message: 'stale', params: { changedBy: 'Bernd B' } })
    expect(await screen.findByTestId('invoice-draft-conflict')).toHaveTextContent(
      deSales.invoices.draft.conflict.changedBy.replace('{{name}}', 'Bernd B'),
    )
    await settle()
    // Saved by someone else while the notice was already open.
    currentInvoice = { ...currentInvoice, updatedAt: '2026-09-21T11:00:00.000Z', items: [{ ...invoice.items[0], unit_price: '99' }] }
    fireEvent.click(screen.getByRole('button', { name: deSales.invoices.draft.conflict.reload }))
    await waitFor(() => expect(price()).toHaveValue('99,00'))
    expect(screen.queryByTestId('invoice-draft-conflict')).not.toBeInTheDocument()

    // The next change builds on the version that was just loaded.
    fireEvent.change(price(), { target: { value: '100' } })
    await waitFor(() => expect(patches).toHaveLength(2), { timeout: 3000 })
    expect(patches[1]).toMatchObject({ expectedUpdatedAt: '2026-09-21T11:00:00.000Z', items: [{ unitPrice: 100 }] })
    unmount()
    expect(vi.mocked(toast.error).mock.calls.map(([title]) => title)).not.toContain(commonDe.documentSave.leaveError)
  })
})

const exchangeItems = [
  { id: 'part', description: 'Starter (AT)', quantity: '1', unit_price: '100', tax_rate: '19', line_total: '100', line_kind: 'PART_EXCHANGE' },
  { id: 'vat', description: 'zzgl. Umsatzsteuer Altteil', quantity: '1', unit_price: '0', tax_rate: '19', line_total: '0', line_kind: 'ALTTEIL_VAT', linked_line_id: 'part', core_value_net: '10.00' },
  { id: 'charge', description: 'Altteilpfand', quantity: '1', unit_price: '50', tax_rate: '19', line_total: '50', line_kind: 'CORE_CHARGE', linked_line_id: 'part' },
]

const total = () => screen.getByTestId('document-total-gross').querySelector('dd')?.textContent?.replace(/\s/g, ' ')

describe('Invoice draft with linked lines (AUT-4908)', () => {
  it('WHEN an exchange part is drafted THEN linked lines are read-only and the total has the old-part VAT', async () => {
    currentInvoice = { ...invoice, allowed_tax_rates: [19, 7, 0], items: exchangeItems } as typeof invoice
    renderDraft()
    await screen.findByText('Altteilpfand')

    expect(total()).toBe('€ 180,40')
    expect(screen.queryByDisplayValue('Altteilpfand')).not.toBeInTheDocument()
    expect(screen.getByDisplayValue('Starter (AT)')).toBeInTheDocument()
    expect(screen.getByText(deSales.invoiceEditor.lineItemsTable.linkedHint)).toBeInTheDocument()
    expect(patches).toHaveLength(0)
  })

  it('WHEN the part quantity changes THEN only the part is sent and the linked lines come from the answer', async () => {
    currentInvoice = { ...invoice, allowed_tax_rates: [19, 7, 0], items: exchangeItems } as typeof invoice
    renderDraft()
    await screen.findByText('Altteilpfand')

    fireEvent.change(document.getElementById('line-0-quantity')!, { target: { value: '2' } })
    await waitFor(() => expect(patches).toHaveLength(1), { timeout: 4000 })
    expect((patches[0] as { items: unknown[] }).items).toEqual([expect.objectContaining({ id: 'part', quantity: 2 })])

    held[0].respond(200, {
      ...currentInvoice,
      items: [
        { ...exchangeItems[0], quantity: '2' },
        { ...exchangeItems[1], quantity: '2', core_value_net: '20.00' },
        { ...exchangeItems[2], quantity: '2' },
      ],
    })
    await waitFor(() => expect(total()).toBe('€ 360,80'))
  })

  it('WHEN the answer brings a part under a new id THEN its linked lines show and the next save names it', async () => {
    const part = { ...exchangeItems[0], line_kind: undefined }
    currentInvoice = { ...invoice, allowed_tax_rates: [19, 7, 0], items: [part] } as typeof invoice
    renderDraft()
    await screen.findByDisplayValue('Starter (AT)')

    fireEvent.change(document.getElementById('line-0-quantity')!, { target: { value: '2' } })
    await waitFor(() => expect(patches).toHaveLength(1), { timeout: 4000 })
    held[0].respond(200, {
      ...currentInvoice,
      items: [
        { ...part, id: 'part-new', quantity: '2' },
        { ...exchangeItems[2], linked_line_id: 'part-new', quantity: '2' },
      ],
    })

    expect(await screen.findByText('Altteilpfand')).toBeInTheDocument()
    await waitFor(() => expect(patches).toHaveLength(2), { timeout: 4000 })
    expect((patches[1] as { items: unknown[] }).items).toEqual([expect.objectContaining({ id: 'part-new' })])
  })

  it('WHEN a note is saved with a changed quantity THEN the linked lines follow its answer', async () => {
    currentInvoice = { ...invoice, allowed_tax_rates: [19, 7, 0], items: exchangeItems } as typeof invoice
    renderDraft()
    await screen.findByDisplayValue('Starter (AT)')

    fireEvent.change(document.getElementById('line-0-quantity')!, { target: { value: '2' } })
    fireEvent.click(screen.getByText('Alt'))
    const field = screen.getByRole('textbox', { name: deSales.invoices.draft.internalNotesAria })
    fireEvent.change(field, { target: { value: 'Neu' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(patches).toHaveLength(1), { timeout: 4000 })
    held[0].respond(200, { ...currentInvoice, items: exchangeItems.map((item) => ({
      ...item,
      quantity: '2',
      ...('core_value_net' in item && item.core_value_net ? { core_value_net: '20' } : {}),
    })) })

    expect(await screen.findByText(/360,80/)).toBeInTheDocument()
  })
})
