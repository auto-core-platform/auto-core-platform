import { onlineManager, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createAppQueryClient } from '@/api/query-client'
import { creditNoteKeys } from '@/api/useCreditNotes'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { openMoreMenu } from '@/test/more-menu'
import deCommon from '../../../../../locales/de/common.json'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import CreditNoteDetailPage from './CreditNoteDetailPage'

/** The page with its real requests: only `fetch` is replaced, so a request that drops the HTTP status fails here. */
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/lib/firebase', () => ({ firebaseAuth: { currentUser: null }, firebaseConfigMissing: false }))

const { detail, reversal } = deFinance.creditNotes
const retry = deCommon.recordPage.retry
const NOTE_PATH = '/api/credit-notes/cn-1'
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const draft = {
  id: 'cn-1', originalInvoiceId: 'inv-1', originalInvoiceNumber: 'RE-2026-0001', status: 'DRAFT', creditNumber: null, date: '2026-03-01',
  reason: 'Falsche Menge', version: 1, totalNet: '50.00', totalTax: '10.00', totalGross: '60.00',
  items: [{ id: 'ci-1', originalInvoiceItemId: 'line-1', quantity: '1', snapshot: null }],
  remainingLines: [{ originalItemId: 'line-1', remainingQuantity: '1', remainingNet: '50.00', remainingTax: '10.00', remainingGross: '60.00' }],
}
const issued = { ...draft, status: 'FINALIZED', creditNumber: 'CN-2026-0001', pdfGeneratedAt: '2026-03-02T00:00:00.000Z' }
const invoice = { id: 'inv-1', status: 'FINALIZED', invoice_number: 'RE-2026-0001', date: '2026-02-01T00:00:00.000Z', customer: null, items: [] }

let answerNote: () => Response | Promise<Response>
let answerReverse: () => Response
const noteRequests = vi.fn()

function answer(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), 'http://localhost').pathname
  if (path === NOTE_PATH) {
    noteRequests()
    return Promise.resolve().then(answerNote)
  }
  if (path === `${NOTE_PATH}/reversal` && init?.method === 'POST') return Promise.resolve(answerReverse())
  if (path === '/api/sales/invoices/inv-1') return Promise.resolve(json(200, invoice))
  if (path === `${NOTE_PATH}/reversal`) return Promise.resolve(json(200, { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false }))
  return Promise.resolve(json(200, {}))
}

/** What Ctrl+K gets for this record. */
function PaletteSteps() {
  const items = useCurrentRecordActions({ entity: 'credit_note', id: 'cn-1' })
  return <output data-testid="palette">{[...new Set(items.map(({ id }) => id))].sort().join(' ')}</output>
}

function renderPage() {
  const client = createAppQueryClient()
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/finance/credit-notes/cn-1']}>
        <Routes>
          <Route path="/finance/credit-notes/:id" element={<><CreditNoteDetailPage /><PaletteSteps /></>} />
        </Routes>
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

const expectWayBack = () => expect(screen.getByRole('link', { name: detail.backToList })).toHaveAttribute('href', '/finance/credit-notes')
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
/** A failure without an answer is asked for once more after a second before it shows. */
const LATE = { timeout: 4000 }

beforeEach(() => vi.stubGlobal('fetch', vi.fn(answer)))
afterEach(() => {
  cleanup()
  onlineManager.setOnline(true)
  vi.unstubAllGlobals()
  noteRequests.mockClear()
})

describe('credit note page that does not load', () => {
  it('404: says not found and leads back, without a second try', async () => {
    answerNote = () => json(404, { statusCode: 404, message: 'x' })
    renderPage()

    expect(await screen.findByText(detail.notFound)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: retry })).not.toBeInTheDocument()
    expectWayBack()
  })

  it.each([
    ['500', () => json(500, { statusCode: 500, message: 'x' })],
    ['no answer from the network', offline],
  ] as const)('%s: says it could not be loaded, leads back, and a second try works', async (_name, failure) => {
    answerNote = failure
    renderPage()

    expect(await screen.findByText(detail.loadFailed, undefined, LATE)).toBeInTheDocument()
    expect(screen.queryByText(detail.notFound)).not.toBeInTheDocument()
    expectWayBack()

    answerNote = () => json(200, draft)
    fireEvent.click(screen.getByRole('button', { name: retry }))
    expect(await screen.findByLabelText(deFinance.columns.reason, { exact: false })).toHaveValue('Falsche Menge')
  })

  it('the browser is offline: says it could not be loaded, and loads by itself once the network is back', async () => {
    onlineManager.setOnline(false)
    answerNote = () => json(200, draft)
    renderPage()

    expect(await screen.findByText(detail.loadFailed)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: retry })).toBeEnabled()
    expectWayBack()

    onlineManager.setOnline(true)
    expect(await screen.findByLabelText(deFinance.columns.reason, { exact: false })).toHaveValue('Falsche Menge')
  })

  it('403: shows the reason of the API', async () => {
    answerNote = () => json(403, { statusCode: 403, message: 'x' })
    renderPage()

    expect(await screen.findByText(deErrors.codes.HTTP_403)).toBeInTheDocument()
    expect(screen.queryByText(detail.notFound)).not.toBeInTheDocument()
    expectWayBack()
  })

  it('a failed refresh in the background keeps the open note and what is typed', async () => {
    answerNote = () => json(200, draft)
    const client = renderPage()
    const reason = await screen.findByLabelText(deFinance.columns.reason, { exact: false })
    fireEvent.change(reason, { target: { value: 'Neuer Grund' } })
    noteRequests.mockClear()

    answerNote = () => json(500, { statusCode: 500, message: 'x' })
    await client.invalidateQueries({ queryKey: creditNoteKeys.detail('cn-1') }, { throwOnError: false })

    await waitFor(() => expect(client.getQueryState(creditNoteKeys.detail('cn-1'))?.status).toBe('error'), LATE)
    expect(noteRequests).toHaveBeenCalled()
    expect(reason).toBeInTheDocument()
    expect(reason).toHaveValue('Neuer Grund')
    expect(screen.queryByText(detail.loadFailed)).not.toBeInTheDocument()
  })
})

describe('keyboard on the credit note page', () => {
  it('Ctrl+Enter runs the main step of a draft', async () => {
    answerNote = () => json(200, draft)
    renderPage()
    await screen.findByRole('button', { name: detail.actions.finalize })

    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(detail.finalizeDialog.title)
  })

  it.each([
    ['a draft', draft, detail.actions.void],
    ['an issued note', issued, reversal.action],
  ] as const)('Ctrl+K offers the same steps as the page on %s', async (_name, note, inMenu) => {
    answerNote = () => json(200, note)
    renderPage()
    const main = await screen.findByTestId('page-main-action')
    const mainStep = within(main).getByRole('button').dataset.actionId
    await screen.findByRole('button', { name: deCommon.peek.moreActions })
    openMoreMenu(deCommon.peek.moreActions)
    const menuStep = (await screen.findByRole('menuitem', { name: new RegExp(inMenu) })).dataset.actionId

    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    expect(screen.getByTestId('palette')).toHaveTextContent([mainStep, menuStep].sort().join(' '))
  })

  it.each([[true, null], [false, { id: 'inv-2', invoiceNumber: 'RE-2026-0002' }]] as const)(
    'AUT-4541: WHEN a released delivery is billable: %s THEN Ctrl+K offers the recipient step only then',
    async (billable, newInvoice) => {
      const delivery = {
        id: 'd-1', deliveryNumber: 'LS-2026-000001', deliveryDate: '2026-02-05', salesOrderId: 'so-1', orderNumber: 'SO-2026-1001',
        openNet: '50.00', recipient: { id: 'cust-1', name: 'Muster GmbH' }, billable, invoice: newInvoice,
      }
      answerNote = () => json(200, { ...issued, billingError: true, releasedDeliveries: [delivery] })
      renderPage()
      await screen.findByText('LS-2026-000001')
      await waitFor(() => expect(screen.getByTestId('palette')).toHaveTextContent('creditNote.reverse'))
      expect(screen.getByTestId('palette').textContent?.includes('creditNote.changeRecipient')).toBe(billable)
    },
  )
})

describe('credit note that somebody else reversed meanwhile (AUT-4541)', () => {
  it('WHEN the reversal is refused THEN the page shows the note as reversed without the step', async () => {
    answerNote = () => json(200, issued)
    renderPage()
    await screen.findByRole('button', { name: deCommon.peek.moreActions })
    openMoreMenu(deCommon.peek.moreActions)
    fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(reversal.action) }))
    const question = within(await screen.findByRole('alertdialog'))

    answerReverse = () => json(409, { statusCode: 409, code: 'CREDIT_NOTE_ALREADY_REVERSED', message: 'x' })
    answerNote = () => json(200, { ...issued, status: 'REVERSED', reversalNumber: 'ST-2026-0001', reversalDate: '2026-03-05' })
    fireEvent.click(question.getByRole('button', { name: reversal.confirm }))

    expect(await screen.findByTestId('credit-note-reversed')).toHaveTextContent('ST-2026-0001')
    await waitFor(() => expect(screen.getByTestId('palette')).not.toHaveTextContent('creditNote.reverse'))
    expect(document.querySelector('[data-action-id="creditNote.reverse"]')).toBeNull()
  })
})
