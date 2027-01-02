import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { changeUiLanguage } from '@/lib/i18n'
import { MemoryRouter } from 'react-router-dom'
import { FinishOrderDialog } from './FinishOrderDialog'

const fetchEstimate = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop-estimates', () => ({
  fetchWorkshopOrderEstimate: fetchEstimate,
  workshopEstimateKeys: { order: (id: string) => ['estimates', 'order', id] },
}))

const issuePart = vi.hoisted(() => vi.fn())
const cancelRequest = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop-part-lines', () => ({
  useIssueWorkshopPartLine: () => ({ mutateAsync: issuePart, isPending: false }),
  useCancelWorkshopPartRequest: () => ({ mutateAsync: cancelRequest, isPending: false }),
  useUndoIssueWorkshopPartLine: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReturnStagedWorkshopPartLine: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/client')>()), fetchWithAuth }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})

const ORDER = {
  id: 'order-1',
  order_number: 'WO-2026-0009',
  status: 'IN_PROGRESS',
  loanerBooking: null,
  customer: { id: 'c-1', email: 'kunde@example.test', contact_email_ok: true },
  tasks: [
    { id: 'a', title: 'Bremsen prüfen', status: 'DONE', done: true, lineItems: [{ id: 'l1', type: 'LABOR', qty: 1, unitPrice: 50, actualHours: 1.5 }] },
    { id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', done: false, lineItems: [{ id: 'l2', type: 'PART', qty: 1, unitPrice: 90, partExecutionStatus: 'CONSUMED' }] },
  ],
} as unknown as WorkshopOrder

const BLOCKED = {
  ...ORDER,
  tasks: [
    ORDER.tasks![0],
    { id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', done: false, lineItems: [{ id: 'l2', type: 'PART', qty: 1, unitPrice: 90, partExecutionStatus: 'PENDING_PICK', blocksCompletion: true, itemNo: 'BP-1014-ZF', description: 'Bremsbelag' }] },
  ],
} as unknown as WorkshopOrder

function renderDialog(
  order: WorkshopOrder,
  onDecision = vi.fn(),
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  openTaskIds?: string[],
) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <FinishOrderDialog order={order} taskId='b' openTaskIds={openTaskIds} onDecision={onDecision} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return onDecision
}

describe('FinishOrderDialog (AUT-2026)', () => {
  beforeEach(async () => {
    await registerGermanUiForTests()
    fetchEstimate.mockReset().mockResolvedValue(null)
    issuePart.mockReset().mockResolvedValue({})
    cancelRequest.mockReset().mockResolvedValue({})
    fetchWithAuth.mockReset().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) })
  })

  it('lists an open mechanic finding with its task and still lets the advisor finish (AUT-4464)', async () => {
    fetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ proposal_id: 'p1', status: 'PENDING', workshop_task_id: 'b', finding_text: 'Hitzeschild lose' }] }),
    })
    const onDecision = renderDialog(ORDER)
    expect(await screen.findByTestId('open-findings-hint')).toHaveTextContent('Batterie erneuern: Hitzeschild lose')
    fireEvent.click(screen.getByRole('button', { name: 'Fertigmelden' }))
    expect(onDecision).toHaveBeenCalledWith({ notifyCustomer: false })
  })

  it('counts the open tasks it finishes together and names the parts that block any of them', async () => {
    const open = { ...BLOCKED, tasks: BLOCKED.tasks!.map((task) => ({ ...task, status: 'IN_PROGRESS', done: false })) } as WorkshopOrder
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => open })
    renderDialog(open, vi.fn(), undefined, ['a', 'b'])
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription('Mit der Bestätigung gelten 2 offene Aufgaben als erledigt.')
    expect(screen.getByTestId('part-blocker-l2')).toHaveTextContent('Bremsbelag')
    expect(screen.getByRole('button', { name: 'Fertigmelden' })).toBeDisabled()
  })

  it('shows Ist-Zeit per task and in total', async () => {
    renderDialog(ORDER)
    const summary = await screen.findByTestId('finish-order-summary')
    expect(within(summary).getByText('Bremsen prüfen')).toBeInTheDocument()
    expect(within(summary).getAllByText('1,50 h')).toHaveLength(2)
    expect(within(summary).queryByText(/Keine Arbeitszeit gestempelt/)).not.toBeInTheDocument()
  })

  it('shows clocked time as Ist when no hours were entered by hand (AUT-2468)', async () => {
    renderDialog({ ...ORDER, tasks: [{ id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', trackedHours: 0.5, lineItems: [{ id: 'l', type: 'LABOR', qty: 1, unitPrice: 50 }] }] } as unknown as WorkshopOrder)
    const summary = await screen.findByTestId('finish-order-summary')
    expect(within(summary).getAllByText('0,50 h')).toHaveLength(2)
    expect(screen.queryByText(/Keine Arbeitszeit gestempelt/)).not.toBeInTheDocument()
  })

  it('counts a running time up to now, marks it and names the billed hours (AUT-4060)', async () => {
    // A fixed time: with the real one the minute may change while the test runs.
    vi.useFakeTimers({ now: new Date('2026-12-04T10:00:00.000Z'), toFake: ['Date'] })
    onTestFinished(() => void vi.useRealTimers())
    const runningStartedAt = ['2026-12-04T08:45:00.000Z']
    renderDialog({ ...ORDER, tasks: [{ id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', runningStartedAt, lineItems: [{ id: 'l', type: 'LABOR', qty: 1, unitPrice: 50 }] }] } as unknown as WorkshopOrder)
    const summary = await screen.findByTestId('finish-order-summary')
    expect(within(summary).getByText('Batterie erneuern').closest('li')).toHaveTextContent('1,25 h · läuftVerrechnet 1,00 h')
    expect(screen.queryByText(/Keine Arbeitszeit gestempelt/)).not.toBeInTheDocument()
  })

  it('hints at 0,00 h when no labor time is clocked and hides the empty open-items heading', async () => {
    renderDialog({ ...ORDER, tasks: [{ id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', lineItems: [{ id: 'l', type: 'LABOR', qty: 1, unitPrice: 50 }] }] } as unknown as WorkshopOrder)
    expect(await screen.findByText('Keine Arbeitszeit gestempelt (Ist 0,00 h).')).toBeInTheDocument()
    expect(screen.queryByText('Offene Punkte')).not.toBeInTheDocument()
  })

  it('names an order without billable items as an open item and still lets the advisor finish', async () => {
    const onDecision = renderDialog({ ...ORDER, tasks: [{ id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', lineItems: [] }] } as unknown as WorkshopOrder)
    expect(await within(await screen.findByTestId('finish-order-open-items')).findByText('Keine abrechenbaren Positionen (€ 0,00).')).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: 'Fertigmelden' })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    expect(onDecision).toHaveBeenCalledWith({ notifyCustomer: false })
  })

  it('shows no € 0,00 hint when a position bills', async () => {
    renderDialog(ORDER)
    await screen.findByTestId('finish-order-summary')
    expect(screen.queryByText(/Keine abrechenbaren Positionen/)).not.toBeInTheDocument()
  })

  it('lists an unapproved estimate and open parts as open items', async () => {
    fetchEstimate.mockResolvedValue({ estimate_number: 'KV-2026-0004', versions: [{ status: 'DRAFT' }] })
    renderDialog(BLOCKED)
    const items = await screen.findByTestId('finish-order-open-items')
    expect(await within(items).findByText('KVA KV-2026-0004 nicht beauftragt.')).toBeInTheDocument()
    expect(within(items).queryByText(/Teil noch nicht entnommen/)).not.toBeInTheDocument()
  })

  it('offers no "Fertigmelden" while a part blocks: disabled, reason under the button, part and next step named', async () => {
    const onDecision = renderDialog(BLOCKED)
    const confirm = await screen.findByRole('button', { name: 'Fertigmelden' })
    expect(confirm).toBeDisabled()
    expect(screen.getByTestId('finish-order-blocked-reason')).toHaveTextContent('Erst Teile entnehmen oder Anforderung stornieren.')
    expect(confirm).toHaveAttribute('aria-describedby', 'finish-order-blocked-reason')
    const blocker = screen.getByTestId('part-blocker-l2')
    expect(blocker).toHaveTextContent('Nicht kommissioniert: BP-1014-ZF Bremsbelag × 1')
    expect(within(blocker).getByRole('link', { name: 'Kommissionieren' })).toHaveAttribute('href', '/workshop/pick-list')
    fireEvent.click(confirm)
    expect(onDecision).not.toHaveBeenCalled()
  })

  it('a staged part offers "Entnehmen" that calls the back-office issue', async () => {
    const staged = {
      ...ORDER,
      tasks: [{ id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', lineItems: [{ id: 'l2', type: 'PART', qty: 2, itemNo: 'BP-1014-ZF', partExecutionStatus: 'STAGED', blocksCompletion: true }] }],
    } as unknown as WorkshopOrder
    renderDialog(staged)
    fireEvent.click(await screen.findByRole('button', { name: /^Entnehmen:/ }))
    expect(issuePart).toHaveBeenCalledWith({ orderId: 'order-1', taskId: 'b', lineItemId: 'l2' })
  })

  it('an open free-text request offers "Anforderung stornieren"', async () => {
    const requested = {
      ...ORDER,
      tasks: [{ id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', lineItems: [{ id: 'l3', type: 'PART', qty: 1, description: 'Wischerblatt', partExecutionStatus: 'REQUESTED', catalogItemId: null, blocksCompletion: true }] }],
    } as unknown as WorkshopOrder
    renderDialog(requested)
    fireEvent.click(await screen.findByRole('button', { name: /^Anforderung stornieren:/ }))
    expect(cancelRequest).toHaveBeenCalledWith({ lineItemId: 'l3' })
  })

  it('judges blockers by the server flag only: a PENDING_PICK line without blocksCompletion does not block', async () => {
    const unflagged = {
      ...ORDER,
      tasks: [{ id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', lineItems: [{ id: 'l2', type: 'PART', qty: 1, partExecutionStatus: 'PENDING_PICK', blocksCompletion: false }] }],
    } as unknown as WorkshopOrder
    renderDialog(unflagged)
    expect(await screen.findByRole('button', { name: 'Fertigmelden' })).toBeEnabled()
    expect(screen.queryByTestId('part-blocker-list')).not.toBeInTheDocument()
  })

  it('lists an open loaner car', async () => {
    renderDialog({ ...ORDER, tasks: [], loanerBooking: { status: 'HANDED_OVER' } } as unknown as WorkshopOrder)
    expect(await screen.findByText('Ersatzwagen noch nicht zurückgegeben.')).toBeInTheDocument()
  })

  it('never pre-ticks "Kunde benachrichtigen", even with a confirmed address, and shows the address', async () => {
    renderDialog(ORDER)
    expect(await screen.findByRole('checkbox', { name: /Kunde benachrichtigen/ })).not.toBeChecked()
    expect(screen.getByTestId('finish-order-notify-address')).toHaveTextContent('An kunde@example.test')
  })

  it('reports no notification on confirm while the box stays unticked', async () => {
    const onDecision = renderDialog(ORDER)
    fireEvent.click(await screen.findByRole('button', { name: 'Fertigmelden' }))
    expect(onDecision).toHaveBeenCalledWith({ notifyCustomer: false })
  })

  it('reports the notification choice once ticked', async () => {
    const onDecision = renderDialog(ORDER)
    fireEvent.click(await screen.findByRole('checkbox', { name: /Kunde benachrichtigen/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Fertigmelden' }))
    expect(onDecision).toHaveBeenCalledTimes(1)
    expect(onDecision).toHaveBeenCalledWith({ notifyCustomer: true })
  })

  it.each([
    ['no address', { id: 'c-1', email: null, contact_email_ok: false }, 'Keine bestätigte E-Mail-Adresse'],
    ['an unconfirmed address', { id: 'c-1', email: 'kunde@example.test', contact_email_ok: false }, 'kunde@example.test (nicht bestätigt)'],
  ])('cannot select the notification with %s', async (_label, customer, text) => {
    const onDecision = renderDialog({ ...ORDER, customer } as unknown as WorkshopOrder)
    const box = await screen.findByRole('checkbox', { name: /Kunde benachrichtigen/ })
    expect(box).toBeDisabled()
    expect(box).not.toBeChecked()
    expect(screen.getByTestId('finish-order-notify-address')).toHaveTextContent(text)
    fireEvent.click(screen.getByRole('button', { name: 'Fertigmelden' }))
    expect(onDecision).toHaveBeenCalledWith({ notifyCustomer: false })
  })

  describe('intake approval limit (AUT-3894)', () => {
    const draft = { estimate_number: 'KV-2026-0004', versions: [{ status: 'DRAFT' }] }
    const withLimit = (check: Partial<NonNullable<WorkshopOrder['approvalLimitCheck']>>) =>
      ({
        ...ORDER,
        approvalLimitCheck: { limit_cents: 5000, current_gross: '113.05', exceeded: false, covers_approval: false, ...check },
      }) as WorkshopOrder

    it('asks for no reason when the limit covers a draft estimate', async () => {
      fetchEstimate.mockResolvedValue(draft)
      const client = new QueryClient()
      const onDecision = renderDialog(withLimit({ limit_cents: 20000, covers_approval: true }), vi.fn(), client)
      // The assertions below mean something only once the draft estimate has arrived.
      await waitFor(() => expect(client.getQueryState(['estimates', 'order', 'order-1'])?.status).toBe('success'))
      expect(screen.queryByRole('textbox', { name: /Grund/ })).not.toBeInTheDocument()
      expect(screen.queryByText(/nicht freigegeben/)).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Fertigmelden' }))
      expect(onDecision).toHaveBeenCalledWith({ notifyCustomer: false })
    })

    it('names the exceeded limit as an open item', async () => {
      renderDialog(withLimit({ exceeded: true }))
      const items = await screen.findByTestId('finish-order-open-items')
      expect(items.textContent?.replace(/\s/g, ' ')).toContain('Freigabegrenze € 50,00 überschritten (aktuell € 113,05).')
      expect(screen.getByRole('button', { name: 'Fertigmelden' })).toBeEnabled()
    })
  })

  describe('unapproved estimate: the reason is asked inline in this dialog (AUT-2624)', () => {
    beforeEach(() => {
      fetchEstimate.mockResolvedValue({ estimate_number: 'KV-2026-0004', versions: [{ status: 'DRAFT' }] })
    })

    it('focuses the reason field, locks "Fertigmelden" and says "Grund erforderlich" directly under it', async () => {
      renderDialog(ORDER)
      const field = await screen.findByRole('textbox', { name: /Grund/ })
      expect(field).toHaveFocus()
      expect(field).toHaveAttribute('aria-required', 'true')
      const confirm = screen.getByRole('button', { name: 'Fertigmelden' })
      expect(confirm).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Grund erforderlich')
      expect(confirm).toHaveAttribute('aria-describedby', screen.getByTestId('disabled-reason').id)
    })

    it('hands the reason to the caller on confirm and shows no second dialog', async () => {
      const onDecision = renderDialog(ORDER)
      fireEvent.change(await screen.findByRole('textbox', { name: /Grund/ }), { target: { value: '  Kunde telefonisch einverstanden ' } })
      expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Fertigmelden' }))
      expect(onDecision).toHaveBeenCalledWith({ notifyCustomer: false, estimateOverrideReason: 'Kunde telefonisch einverstanden' })
    })

    it('asks no reason without an open estimate', async () => {
      fetchEstimate.mockResolvedValue(null)
      renderDialog(ORDER)
      await screen.findByTestId('finish-order-summary')
      expect(screen.queryByRole('textbox', { name: /Grund/ })).not.toBeInTheDocument()
    })
  })

  it('reports null on cancel', async () => {
    const onDecision = renderDialog(ORDER)
    fireEvent.click(await screen.findByRole('button', { name: 'Abbrechen' }))
    expect(onDecision).toHaveBeenCalledTimes(1)
    expect(onDecision).toHaveBeenCalledWith(null)
  })
})

describe('FinishOrderDialog with a safety defect (AUT-3197)', () => {
  const order = {
    ...ORDER,
    openSafetyDefects: [
      { id: 'd1', workshop_task_id: 'b', finding_text: 'Traggelenk ausgeschlagen', customer_informed: null, created_at: '2026-01-01T00:00:00.000Z' },
    ],
  } as WorkshopOrder

  beforeEach(async () => {
    await changeUiLanguage('de')
    fetchEstimate.mockReset().mockResolvedValue(null)
    fetchWithAuth.mockReset().mockResolvedValue({ ok: true, json: async () => order })
  })

  it('finishes only with an answer to "Kunde informiert?"', async () => {
    const onDecision = renderDialog(order)
    const confirm = screen.getByRole('button', { name: 'Fertigmelden' })
    expect(screen.getByTestId('finish-order-safety')).toHaveTextContent('Traggelenk ausgeschlagen')
    await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Bitte Ja oder Nein wählen'))
    expect(confirm).toBeDisabled()

    fireEvent.click(screen.getByRole('radio', { name: 'Ja' }))
    fireEvent.change(screen.getByRole('textbox', { name: /Informierte Person/ }), { target: { value: 'Max Muster' } })
    fireEvent.click(confirm)

    expect(onDecision).toHaveBeenCalledWith({
      notifyCustomer: false,
      safetyDefectAnswer: { customerInformed: true, informedName: 'Max Muster' },
    })
  })
})
