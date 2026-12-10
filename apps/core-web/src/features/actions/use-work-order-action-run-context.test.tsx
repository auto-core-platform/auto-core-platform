import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BoardHandoverHost } from './BoardHandoverHost'
import { useWorkOrderActionRunContext } from './use-work-order-action-run-context'

const assignMutateAsync = vi.fn()

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/api/loaner-vehicles', () => ({ useCancelLoanerBooking: () => ({ mutateAsync: vi.fn() }), useNoShowLoanerBooking: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('@/api/workshop', () => ({
  useAssignBoard: () => ({ mutateAsync: assignMutateAsync }),
  useGenerateWorkshopPdf: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopOrder: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopTask: () => ({ mutateAsync: vi.fn() }),
  useWorkshopResources: () => ({
    data: { mechanics: [{ id: 'mech-2', name: 'Florian Brandl', isActive: true }], bays: [] },
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const conflict = () =>
  Object.assign(new Error('confirm'), {
    status: 409,
    data: { code: 'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED' },
  })

describe('work order action run context: assign mechanic (Cmd+K and peek)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await registerGermanUiForTests()
  })

  it('asks for the handover on a 409 and retries with the chosen mode', async () => {
    assignMutateAsync.mockRejectedValueOnce(conflict()).mockResolvedValue({})
    const { result } = renderHook(() => useWorkOrderActionRunContext())
    render(<BoardHandoverHost />)

    const run = result.current.assignMechanic?.('order-1', 'mech-2', 'mech-1')
    expect(await screen.findByTestId('board-handover-dialog')).toHaveTextContent('Florian Brandl')
    fireEvent.click(screen.getByTestId('board-handover-open-only'))
    await run

    expect(assignMutateAsync).toHaveBeenLastCalledWith({
      orderId: 'order-1',
      mechanicId: 'mech-2',
      handover: 'OPEN_TASKS_ONLY',
    })
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('changes nothing when the dialog is cancelled', async () => {
    assignMutateAsync.mockRejectedValue(conflict())
    const { result } = renderHook(() => useWorkOrderActionRunContext())
    render(<BoardHandoverHost />)

    const run = result.current.assignMechanic?.('order-1', 'mech-2', 'mech-1')
    fireEvent.click(await screen.findByTestId('board-handover-cancel'))
    await run

    await waitFor(() => expect(screen.queryByTestId('board-handover-dialog')).not.toBeInTheDocument())
    expect(assignMutateAsync).toHaveBeenCalledTimes(1)
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })
})
