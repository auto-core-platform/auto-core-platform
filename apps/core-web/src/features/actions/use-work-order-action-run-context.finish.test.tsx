import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EntityActionConfirmHost } from './action-confirm-host'
import { useWorkOrderActionRunContext } from './use-work-order-action-run-context'

const updateTaskMutate = vi.hoisted(() => vi.fn())
const order = vi.hoisted(() => ({
  id: 'order-1',
  order_number: 'WO-2026-0009',
  status: 'IN_PROGRESS',
  loanerBooking: null,
  customer: { id: 'c-1', email: 'kunde@example.test', contact_email_ok: true },
  tasks: [
    { id: 'task-0', title: 'Bremsen prüfen', status: 'DONE', done: true, lineItems: [] },
    { id: 'task-1', title: 'Batterie erneuern', status: 'IN_PROGRESS', done: false, lineItems: [] },
  ],
}))
vi.mock('@/features/workshop/estimate-approval-gate', () => ({ estimateApprovalGate: { request: vi.fn(), intercept: vi.fn() } }))
vi.mock('@/api/workshop-estimates', () => ({
  fetchWorkshopOrderEstimate: vi.fn().mockResolvedValue(null),
  workshopEstimateKeys: { order: (id: string) => ['estimates', 'order', id] },
}))
vi.mock('@/api/workshop', () => ({
  useAssignBoard: () => ({ mutateAsync: vi.fn() }),
  useGenerateWorkshopPdf: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopOrder: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopTask: () => ({ mutateAsync: updateTaskMutate }),
  useWorkshopResources: () => ({ data: undefined }),
  workshopKeys: { detail: (id: string) => ['workshop', 'detail', id] },
  workshopOrderDetailQueryOptions: () => ({ queryFn: () => Promise.resolve(order) }),
}))
vi.mock('@/api/loaner-vehicles', () => ({ useCancelLoanerBooking: () => ({ mutateAsync: vi.fn() }), useNoShowLoanerBooking: () => ({ mutateAsync: vi.fn() }), useRepairLoanerDamages: () => ({ mutateAsync: vi.fn() }) }))

function setup() {
  const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>
  const { result } = renderHook(() => useWorkOrderActionRunContext(), { wrapper })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EntityActionConfirmHost />
    </QueryClientProvider>,
  )
  return result.current
}

describe('command palette task status: finishing the order (AUT-2026)', () => {
  beforeEach(async () => {
    await registerGermanUiForTests()
    updateTaskMutate.mockReset().mockResolvedValue({})
    order.tasks[0]!.status = 'DONE'
  })

  it('asks before the last task is set to DONE and sends nothing when cancelled', async () => {
    const run = setup()
    const pending = run.updateTaskStatus?.('order-1', 'task-1', 'DONE', 'IN_PROGRESS')

    expect(await screen.findByRole('heading', { name: 'Auftrag WO-2026-0009 fertigmelden?' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    await pending

    expect(updateTaskMutate).not.toHaveBeenCalled()
  })

  it('sends the update with the explicit notification choice once confirmed', async () => {
    const run = setup()
    const pending = run.updateTaskStatus?.('order-1', 'task-1', 'DONE', 'IN_PROGRESS')

    fireEvent.click(await screen.findByRole('checkbox', { name: /Kunde benachrichtigen/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Fertigmelden' }))
    await pending

    await waitFor(() =>
      expect(updateTaskMutate).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'order-1', taskId: 'task-1', status: 'DONE', notifyCustomer: true }),
      ),
    )
  })

  it('sends no notification flag when the box stays unticked', async () => {
    const run = setup()
    const pending = run.updateTaskStatus?.('order-1', 'task-1', 'DONE', 'IN_PROGRESS')

    fireEvent.click(await screen.findByRole('button', { name: 'Fertigmelden' }))
    await pending

    await waitFor(() => expect(updateTaskMutate).toHaveBeenCalledTimes(1))
    expect(updateTaskMutate.mock.calls[0]![0]).not.toHaveProperty('notifyCustomer', true)
  })

  it('does not ask while another task is still open', async () => {
    order.tasks[0]!.status = 'IN_PROGRESS'
    const run = setup()

    await run.updateTaskStatus?.('order-1', 'task-1', 'DONE', 'IN_PROGRESS')

    expect(screen.queryByRole('heading', { name: /fertigmelden/ })).not.toBeInTheDocument()
    expect(updateTaskMutate).toHaveBeenCalledTimes(1)
  })
})
