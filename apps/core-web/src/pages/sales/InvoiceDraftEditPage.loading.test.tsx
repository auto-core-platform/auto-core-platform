import { QueryClientProvider, onlineManager, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createAppQueryClient } from '@/api/query-client'
import { invoiceKeys } from '@/api/sales'
import { deCommon } from '@/test/de-common'
import { deSales } from '@/test/de-sales'
import InvoiceDraftEditPage from './InvoiceDraftEditPage'

// Only `fetch` is mocked: the request function, its error and the retry rules of the app are the real ones.
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const copy = deSales.invoices.draft
const INVOICE = {
  id: 'inv-1', status: 'DRAFT', draft_number: 'RE-D-14', sales_order_id: 'so-1', customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' },
  date: new Date().toISOString(), due_date: '2099-01-29T00:00:00.000Z', updatedAt: '2026-09-21T10:00:00.000Z',
  total_net: '10.00', total_tax: '2.00', total_gross: '12.00',
  items: [{ id: 'line-1', description: 'Bremsbelag', quantity: '1', unit_price: '10', tax_rate: '20', line_total: '10' }],
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const found = () => Promise.resolve(json(INVOICE))
const failure = (status: number) => () => Promise.resolve(json({ statusCode: status, code: `HTTP_${status}`, message: 'English server text' }, status))
const noNetwork = () => Promise.reject(new TypeError('Failed to fetch'))

let answer: () => Promise<Response>
let reads = 0
let saves: unknown[] = []
/** Holds the answer to a save back, because it renews the loaded draft too. */
let holdSave: Promise<void>
let client: QueryClient

function open() {
  client = createAppQueryClient()
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/sales/invoices/inv-1/edit']}>
        <Routes>
          <Route path="/sales/invoices/:id/edit" element={<InvoiceDraftEditPage />} />
          <Route path="*" element={<p>other page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const RETRY = { name: deCommon.recordPage.retry }
const PATIENT = { timeout: 4000 } // Network and 5xx failures are tried twice, one second apart.
const expectWayBack = () => {
  expect(screen.getByRole('link')).toHaveAttribute('href', '/sales/invoices')
  expect(screen.getByRole('link')).toHaveTextContent(copy.backToListAria)
}
const description = () => screen.findByDisplayValue('Bremsbelag', undefined, PATIENT)

beforeEach(() => {
  reads = 0
  saves = []
  holdSave = Promise.resolve()
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://localhost').pathname
    if (path === '/api/sales-orders/so-1') return Promise.resolve(json({ id: 'so-1', status: 'CONFIRMED', order_number: 'SO-1' }))
    if (path !== '/api/sales/invoices/inv-1') return Promise.resolve(json({ statusCode: 404 }, 404))
    if (init?.method === 'PATCH') {
      saves.push(JSON.parse(String(init.body)))
      return holdSave.then(() => json(INVOICE))
    }
    reads += 1
    return answer()
  }))
})
afterEach(() => {
  cleanup()
  onlineManager.setOnline(true)
  vi.unstubAllGlobals()
})

describe('a draft that does not load', () => {
  it('WHEN the answer is on its way THEN a skeleton shows, and then the draft', async () => {
    let arrive: (response: Response) => void = () => {}
    answer = () => new Promise((resolve) => { arrive = resolve })
    open()
    expect(await screen.findByRole('status')).toBeInTheDocument()
    expect(document.querySelector('.animate-pulse')).not.toBeNull()
    expect(screen.queryByText(copy.notFound)).toBeNull()
    act(() => arrive(json(INVOICE)))
    expect(await description()).toBeInTheDocument()
  })

  it('WHEN the answer is 404 THEN it is not found, with a way back and no second try', async () => {
    answer = failure(404)
    open()
    expect(await screen.findByText(copy.notFound)).toBeInTheDocument()
    expectWayBack()
    expect(screen.queryByRole('button', RETRY)).toBeNull()
    expect(reads).toBe(1)
  })

  it('WHEN the answer is 403 THEN the reason of the API shows below what failed', async () => {
    answer = failure(403)
    open()
    expect(await screen.findByText('Sie haben keine Berechtigung für diese Aktion.')).toBeInTheDocument()
    expect(screen.getByText(copy.loadFailed)).toBeInTheDocument()
    expect(screen.queryByText(copy.notFound)).toBeNull()
    expect(screen.queryByText(/English server text/)).toBeNull()
    expectWayBack()
  })

  it.each([['the answer is 500', failure(500)], ['the network is gone', noNetwork]])(
    'WHEN %s THEN it could not be loaded, and the second try shows the draft',
    async (_case, failing) => {
      answer = failing
      open()
      expect(await screen.findByText(copy.loadFailed, undefined, PATIENT)).toBeInTheDocument()
      expect(screen.queryByText(copy.notFound)).toBeNull()
      expectWayBack()
      answer = found
      fireEvent.click(screen.getByRole('button', RETRY))
      expect(await description()).toBeInTheDocument()
    },
  )

  it('WHEN the browser is offline THEN it says so instead of loading forever, and loads once the network is back', async () => {
    answer = found
    onlineManager.setOnline(false)
    open()
    expect(await screen.findByText(copy.loadFailed)).toBeInTheDocument()
    expectWayBack()
    act(() => onlineManager.setOnline(true))
    expect(await description()).toBeInTheDocument()
  })
})

describe('an open draft', () => {
  it.each([['500', failure(500)], ['404', failure(404)], ['no network', noNetwork]])(
    'WHEN a refresh in the background fails (%s) THEN the page and what is typed stay, and it is still saved',
    async (_case, failing) => {
      answer = found
      let answerSave = () => {}
      holdSave = new Promise((resolve) => { answerSave = resolve })
      open()
      fireEvent.change(await description(), { target: { value: 'Bremsscheibe' } })
      answer = failing
      await act(() => client.refetchQueries({ queryKey: invoiceKeys.detail('inv-1') }))

      expect(client.getQueryState(invoiceKeys.detail('inv-1'))?.status).toBe('error')
      expect(screen.getByRole('heading', { level: 1, name: 'RE-D-14' })).toBeInTheDocument()
      expect(screen.getByDisplayValue('Bremsscheibe')).toBeInTheDocument()
      expect(screen.queryByText(copy.loadFailed)).toBeNull()
      expect(screen.queryByText(copy.notFound)).toBeNull()
      await waitFor(() => expect(saves).toEqual([expect.objectContaining({ items: [expect.objectContaining({ description: 'Bremsscheibe' })] })]), PATIENT)
      answerSave()
      expect(await screen.findByText(deCommon.documentSave.saved)).toBeInTheDocument()
      expect(screen.getByDisplayValue('Bremsscheibe')).toBeInTheDocument()
    },
  )

  it('WHEN Ctrl+Enter is pressed with input that is not saved yet THEN the dialog opens, and confirming saves before it issues', async () => {
    answer = found
    const steps: string[] = []
    const request = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((input, init) => {
      const path = new URL(String(input), 'http://localhost').pathname
      if (init?.method === 'PATCH' || path.endsWith('/finalize')) steps.push(path.endsWith('/finalize') ? 'issue' : 'save')
      return path.endsWith('/finalize') ? Promise.resolve(json({ ...INVOICE, status: 'FINALIZED', invoice_number: 'RE-1' })) : request(input, init)
    })
    open()
    const field = await description()
    await waitFor(() => expect(screen.getByRole('button', { name: copy.finalize })).toBeEnabled())
    fireEvent.change(field, { target: { value: 'Bremsscheibe' } })
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true })

    const dialog = await screen.findByRole('alertdialog')
    expect(steps).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }))

    expect(await screen.findByText('other page')).toBeInTheDocument()
    expect(steps).toEqual(['save', 'issue'])
    expect(saves).toEqual([expect.objectContaining({ items: [expect.objectContaining({ description: 'Bremsscheibe' })] })])
  })
})
