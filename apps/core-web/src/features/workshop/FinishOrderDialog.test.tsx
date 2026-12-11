import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { countOpenParts, FinishOrderDialog } from './FinishOrderDialog'

const fetchEstimate = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop-estimates', () => ({
  fetchWorkshopOrderEstimate: fetchEstimate,
  workshopEstimateKeys: { order: (id: string) => ['estimates', 'order', id] },
}))

const ORDER = {
  id: 'order-1',
  order_number: 'WO-2026-0009',
  status: 'IN_PROGRESS',
  loanerBooking: null,
  tasks: [
    { id: 'a', title: 'Bremsen prüfen', status: 'DONE', done: true, lineItems: [{ id: 'l1', type: 'LABOR', qty: 1, unitPrice: 50, actualHours: 1.5 }] },
    { id: 'b', title: 'Batterie erneuern', status: 'IN_PROGRESS', done: false, lineItems: [{ id: 'l2', type: 'PART', qty: 1, unitPrice: 90, partExecutionStatus: 'PENDING_PICK' }] },
  ],
} as unknown as WorkshopOrder

function renderDialog(order: WorkshopOrder, onDecision = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FinishOrderDialog order={order} taskId='b' onDecision={onDecision} />
    </QueryClientProvider>,
  )
  return onDecision
}

describe('FinishOrderDialog (AUT-2026)', () => {
  beforeEach(async () => {
    await registerGermanUiForTests()
    fetchEstimate.mockReset().mockResolvedValue(null)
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
    renderDialog(ORDER)
    const items = await screen.findByTestId('finish-order-open-items')
    expect(await within(items).findByText('KVA KV-2026-0004 nicht freigegeben.')).toBeInTheDocument()
    expect(within(items).getByText('1 Teil noch nicht entnommen.')).toBeInTheDocument()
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

  it('counts requested and pending parts only', () => {
    expect(countOpenParts(ORDER)).toBe(1)
    expect(countOpenParts({ tasks: [] } as unknown as WorkshopOrder)).toBe(0)
  })
})
