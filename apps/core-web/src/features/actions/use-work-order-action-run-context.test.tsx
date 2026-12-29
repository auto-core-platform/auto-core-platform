import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BoardHandoverHost } from './BoardHandoverHost'
import { useWorkOrderActionRunContext } from './use-work-order-action-run-context'

const assignMutateAsync = vi.fn()
const MECHANICS = [
  { id: 'mech-2', name: 'Florian Brandl', isActive: true, presenceStatus: 'PRESENT', presentSince: null, leaveUntil: null },
  { id: 'mech-3', name: 'Dora Urlaub', isActive: true, presenceStatus: 'ON_LEAVE', presentSince: null, leaveUntil: '2026-12-12' },
  { id: 'mech-4', name: 'Cem Spaet', isActive: true, presenceStatus: 'NOT_PRESENT', presentSince: null, leaveUntil: null },
  { id: 'mech-5', name: 'Uwe Unbekannt', isActive: true, presenceStatus: 'UNKNOWN', presentSince: null, leaveUntil: null },
]

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/features/workshop/finish-order-gate', () => ({ confirmFinishForTaskStatus: vi.fn().mockResolvedValue({}) }))
vi.mock('@/api/loaner-vehicles', () => ({ useCancelLoanerBooking: () => ({ mutateAsync: vi.fn() }), useNoShowLoanerBooking: () => ({ mutateAsync: vi.fn() }), useRepairLoanerDamages: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('@/api/workshop', () => ({
  useAssignBoard: () => ({ mutateAsync: assignMutateAsync }),
  useGenerateWorkshopPdf: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopOrder: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopTask: () => ({ mutateAsync: vi.fn() }),
  useWorkshopResources: () => ({
    data: { mechanics: MECHANICS, bays: [] },
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const conflict = () =>
  Object.assign(new Error('confirm'), {
    status: 409,
    data: { code: 'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED' },
  })

describe('work order action run context: assign mechanic (Cmd+K and peek)', () => {
  // "bis 12.12." drops the year only while the leave ends in the running year.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T08:00:00.000Z'))
  })
  afterAll(() => {
    vi.useRealTimers()
  })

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
      expectedMechanicId: 'mech-1',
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

  it.each([
    ['mech-3', 'Dora Urlaub: Abwesend bis 12.12. – zugewiesen'],
    ['mech-4', 'Cem Spaet ist abwesend (noch nicht da). Zugewiesen.'],
  ])('warns after assigning to the absent mechanic %s', async (mechanicId, message) => {
    assignMutateAsync.mockResolvedValue({})
    const { result } = renderHook(() => useWorkOrderActionRunContext())

    await result.current.assignMechanic?.('order-1', mechanicId, 'mech-1')

    expect(toast.warning).toHaveBeenCalledWith(message)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each([
    ['2026-12-15T08:00:00.000Z', 0],
    ['2026-12-12T08:00:00.000Z', 1],
  ])('warns for the leave ending 12.12. with an appointment at %s: %i time(s)', async (scheduledStartAt, warnings) => {
    assignMutateAsync.mockResolvedValue({})
    const { result } = renderHook(() => useWorkOrderActionRunContext())

    await result.current.assignMechanic?.('order-1', 'mech-3', 'mech-1', { scheduledStartAt })

    expect(toast.warning).toHaveBeenCalledTimes(warnings)
    expect(toast.success).toHaveBeenCalledTimes(1 - warnings)
  })

  it.each(['mech-2', 'mech-5'])('shows only the success toast for the present or unknown mechanic %s', async (id) => {
    assignMutateAsync.mockResolvedValue({})
    const { result } = renderHook(() => useWorkOrderActionRunContext())

    await result.current.assignMechanic?.('order-1', id, 'mech-1')

    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.warning).not.toHaveBeenCalled()
  })
})
