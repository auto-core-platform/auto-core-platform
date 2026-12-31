import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { useCurrentRecordActions, useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import PurchaseBillDetailPage from './PurchaseBillDetailPage'

registerGermanUiForTests()

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/features/purchase-bills/components/PurchaseBillLegalEntityField', () => ({
  PurchaseBillLegalEntityField: () => null,
  PurchaseBillLegalEntityAssign: () => null,
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const draft = {
  id: 'pb-1',
  draft_revision: 3,
  status: 'DRAFT',
  vendor_id: 'vendor-1',
  vendor: { id: 'vendor-1', name: 'Teile GmbH' },
  vendor_invoice_number: 'RE-3259',
  invoice_date: '2026-10-01',
  due_date: '2026-10-31',
  total_amount: '120.00',
  lines: [{ id: 'l1', description: 'Bremsbeläge', quantity: '1', unit_price: '100', tax_rate: 20 }],
  payments: [],
}

/** What the server holds; a test changes it to what a colleague did. */
let stored: Record<string, unknown> = draft
/** Answers of the writes, in order; a write without one succeeds with the next revision. */
let writeAnswers: Array<{ status: number; body: object }> = []
let writes: Array<{ method: string; url: string; body?: { expectedRevision?: number; vendorInvoiceNumber?: string } }> = []

const conflict = (code: string) => ({
  status: 409,
  body: { code, message: code, changedBy: 'Carla Colleague', changedAt: new Date().toISOString() },
})

beforeEach(() => {
  vi.clearAllMocks()
  stored = draft
  writeAnswers = []
  writes = []
  vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))
    if (method === 'GET') {
      if (url.includes('tax-policy')) return json({ allowedRates: [20, 10, 0], standardRate: 20, countryIso: 'AT' })
      if (url.includes('posting-lock')) return json({ lockDay: null })
      if (url.startsWith('/api/purchase-invoices/pb-1') && !url.includes('unbilled')) return json(stored)
      return json(/unbilled|vehicle-purchases/.test(url) ? [] : { data: [], meta: { total: 0 } })
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as object) : undefined
    writes.push({ method, url, body })
    const answer = writeAnswers.shift()
    if (answer) return json(answer.body, answer.status)
    return json({ ...stored, success: true, draft_revision: 3 + writes.length })
  })
})

/** What Cmd+K would offer for this bill right now. */
function PaletteProbe() {
  const items = [...useCurrentRecordActions({ entity: 'purchase_bill', id: 'pb-1' }), ...useMountedPageActions()]
  return <output data-testid="palette">{items.map((item) => item.id).join(' ')}</output>
}

const palette = () => screen.getByTestId('palette').textContent

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <PaletteProbe />
      <MemoryRouter initialEntries={['/purchase-bills/pb-1']}>
        <Routes>
          <Route path="/purchase-bills/:id" element={<PurchaseBillDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const numberField = () => screen.findByLabelText(deFinance.purchaseBills.form.vendorBillNumber)
const type = async (value: string) => fireEvent.change(await numberField(), { target: { value } })
const savedTimes = (count: number) => waitFor(() => expect(writes).toHaveLength(count), { timeout: 3000 })

describe('PurchaseBillDetailPage save conflicts (AUT-3259)', () => {
  it('WHEN a draft is saved twice THEN each save sends the revision the previous one returned', async () => {
    renderPage()
    await type('RE-A')
    await savedTimes(1)
    await type('RE-B')
    await savedTimes(2)

    expect(writes.map((write) => write.body?.expectedRevision)).toEqual([3, 4])
  })

  it('WHEN a colleague changed the draft THEN the notice names them, the form is locked and reload shows their state', async () => {
    writeAnswers = [conflict('PURCHASE_INVOICE_STALE')]
    renderPage()
    await numberField()
    stored = { ...draft, draft_revision: 7, vendor_invoice_number: 'RE-COLLEAGUE' }
    await type('RE-MINE')

    const notice = await screen.findByTestId('purchase-bill-conflict', undefined, { timeout: 3000 })
    expect(notice).toHaveTextContent(/Von Carla Colleague um \d\d:\d\d geändert/)
    expect((await numberField()).closest('[inert]')).not.toBeNull()
    expect(notice).toHaveFocus()
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(notice)
    expect(toast.error).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deFinance.purchaseBills.conflict.reload }))

    await waitFor(async () => expect(await numberField()).toHaveValue('RE-COLLEAGUE'))
    expect(screen.queryByTestId('purchase-bill-conflict')).not.toBeInTheDocument()
    await type('RE-AFTER')
    await savedTimes(2)
    expect(writes[1].body?.expectedRevision).toBe(7)
  })

  it('WHEN a colleague posted the draft THEN the posted bill replaces the form with who posted it', async () => {
    writeAnswers = [conflict('PURCHASE_INVOICE_ALREADY_POSTED')]
    renderPage()
    await numberField()
    stored = { ...draft, status: 'POSTED', invoice_number: 'ER-2026-0001', paid_amount: '0.00', open_amount: '120.00' }
    await type('RE-MINE')

    await waitFor(
      () => expect(screen.queryByLabelText(deFinance.purchaseBills.form.vendorBillNumber)).not.toBeInTheDocument(),
      { timeout: 3000 },
    )
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringMatching(/Von Carla Colleague um \d\d:\d\d gebucht/),
      expect.objectContaining({ duration: Infinity }),
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(writes).toHaveLength(1)
  })

  it('WHEN posting meets a changed draft THEN nothing is posted and no second error is shown', async () => {
    writeAnswers = [conflict('PURCHASE_INVOICE_STALE')]
    renderPage()
    await numberField()
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.postBill }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(
      Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent === deFinance.actions.postBill)!,
    )

    await screen.findByTestId('purchase-bill-conflict')
    expect(writes.map((write) => write.method)).toEqual(['PATCH'])
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('WHEN the form is locked by a conflict THEN Cmd+K offers none of its actions', async () => {
    writeAnswers = [conflict('PURCHASE_INVOICE_STALE')]
    renderPage()
    await numberField()
    await waitFor(() => expect(palette()).toContain('purchaseInvoice.postDraft'))
    expect(palette()).toContain('purchaseInvoice.deleteDraft')

    await type('RE-MINE')
    await screen.findByTestId('purchase-bill-conflict', undefined, { timeout: 3000 })

    await waitFor(() => expect(palette()).toBe(''))
  })

  it('WHEN opening the post dialog meets a change THEN it closes so nothing can be posted or returned', async () => {
    writeAnswers = [conflict('PURCHASE_INVOICE_STALE')]
    renderPage()
    await numberField()
    await type('RE-MINE')
    // Before the autosave fires: the post dialog saves the waiting change itself.
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.postBill }))

    await screen.findByTestId('purchase-bill-conflict')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(writes.map((write) => write.method)).toEqual(['PATCH'])
  })

  it('WHEN a saved line is removed THEN the delete names the revision and the next save its successor', async () => {
    renderPage()
    await numberField()
    fireEvent.click(screen.getAllByRole('button', { name: deFinance.purchaseInvoices.create.removeLineAria.replace('{{index}}', '1') })[0])
    await savedTimes(2)

    expect(writes[0]).toMatchObject({ method: 'DELETE', url: '/api/purchase-invoices/pb-1/lines/l1?expectedRevision=3' })
    expect(writes[1].body?.expectedRevision).toBe(4)
  })
})
