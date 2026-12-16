import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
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
}))

const ORDER = {
  id: 'order-1',
  order_number: 'WO-2026-0009',
  status: 'IN_PROGRESS',
  loanerBooking: null,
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

function renderDialog(order: WorkshopOrder, onDecision = vi.fn()) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <FinishOrderDialog order={order} taskId='b' onDecision={onDecision} />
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
  })

  it('shows Ist-Zeit per task and in total', async () => {
    renderDialog(ORDER)
    const summary = await screen.findByTestId('finish-order-summary')
    expect(within(summary).getByText('Bremsen prüfen')).toBeInTheDocument()
    expect(within(summary).getAllByText('1,50 h')).toHaveLength(2)
    expect(within(summary).queryByText(/Keine Arbeitszeit gestempelt/)).not.toBeInTheDocument()
  })

  it('hints at 0,00 h when no labor time is clocked and hides the empty open-items heading', async () => {
    renderDialog({ ...ORDER, tasks: [{ id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', lineItems: [] }] } as unknown as WorkshopOrder)
    expect(await screen.findByText('Keine Arbeitszeit gestempelt (Ist 0,00 h).')).toBeInTheDocument()
    expect(screen.queryByText('Offene Punkte')).not.toBeInTheDocument()
  })

  it('lists an unapproved estimate and open parts as open items', async () => {
    fetchEstimate.mockResolvedValue({ estimate_number: 'KV-2026-0004', versions: [{ status: 'DRAFT' }] })
    renderDialog(BLOCKED)
    const items = await screen.findByTestId('finish-order-open-items')
    expect(await within(items).findByText('KVA KV-2026-0004 nicht freigegeben.')).toBeInTheDocument()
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

  it('reports the notification choice on confirm', async () => {
    const onDecision = renderDialog(ORDER)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Kunde benachrichtigen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fertigmelden' }))
    expect(onDecision).toHaveBeenCalledTimes(1)
    expect(onDecision).toHaveBeenCalledWith({ notifyCustomer: false })
  })

  it('reports null on cancel', async () => {
    const onDecision = renderDialog(ORDER)
    fireEvent.click(await screen.findByRole('button', { name: 'Abbrechen' }))
    expect(onDecision).toHaveBeenCalledTimes(1)
    expect(onDecision).toHaveBeenCalledWith(null)
  })
})
