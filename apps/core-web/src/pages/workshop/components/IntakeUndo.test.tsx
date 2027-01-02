import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import type { WorkshopOrder } from '@/api/types'
import { useIntakeUndo } from '../hooks/useIntakeUndo'
import { useWorkshopOrderCancel } from '../hooks/useWorkshopOrderCancel'
import { IntakeSlotDialog } from './IntakeSlotDialog'
import { OrderStatusMenu } from './OrderStatusMenu'

const api = vi.hoisted(() => ({
  undo: vi.fn(),
  cancel: vi.fn(),
  status: { available: true, block: null as string | null },
  slots: [] as { bayId: string; bayName: string; startAt: string; endAt: string }[],
  earliestStartDate: undefined as string | undefined,
  searches: [] as unknown[],
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/workshop-intake-undo', () => ({
  useUndoIntake: () => ({ mutateAsync: api.undo, isPending: false }),
  useIntakeUndoStatus: (_id: string, enabled: boolean) => ({ data: enabled ? api.status : undefined }),
}))
vi.mock('@/api/workshop-free-slots', () => ({
  useWorkshopFreeSlots: (search: unknown) => {
    if (search) api.searches.push(search)
    const data = search ? { slots: api.slots, earliestStartDate: api.earliestStartDate } : undefined
    return { data, isLoading: false, isError: false }
  },
}))
vi.mock('@/api/workshop', () => ({
  useCancelWorkshopOrder: () => ({ mutateAsync: api.cancel, isPending: false }),
  useReopenCancelledOrder: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('../hooks/useOrderReturnParts', () => ({
  useOrderReturnParts: () => ({
    previewQuery: { data: undefined, refetch: vi.fn() },
    resetReturnLocations: vi.fn(),
    stagedParts: [],
    returnLocations: [],
    issuedParts: [],
    issuedReturns: [],
  }),
}))
vi.mock('@/features/part-cancellations/use-on-order-wish', () => ({
  useOnOrderWish: () => ({ parts: [], wish: 'CANCEL', setWish: vi.fn(), send: vi.fn() }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})

const order = { id: 'wo-1', status: 'INTAKE', tasks: [], intakeUndoOffered: true } as unknown as WorkshopOrder

const bayTaken = Object.assign(new Error('taken'), { status: 409, data: { code: 'WORKSHOP_BAY_OCCUPIED' } })

function SlotHarness() {
  const undo = useIntakeUndo('wo-1')
  return (
    <>
      <button type="button" data-action-exempt="ui-state" onClick={() => void undo.undo()}>
        take back
      </button>
      <IntakeSlotDialog undo={undo} start="2030-01-07T08:00:00Z" end="2030-01-07T10:00:00Z" />
    </>
  )
}

async function openMenu(value: WorkshopOrder) {
  render(
    <MemoryRouter>
      <OrderStatusMenu order={value} onRequestCancel={vi.fn()} onRequestAbort={vi.fn()} onRequestIntakeUndo={vi.fn()} onRequestReopenCancelled={vi.fn()} />
    </MemoryRouter>,
  )
  fireEvent.keyDown(screen.getByTestId('order-status-trigger'), { key: 'Enter' })
  return screen.findByTestId('order-status-menu')
}

const UNDO_ITEM = 'order-status-item-workOrder.intakeUndo'

describe('taking back an intake (AUT-3915)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.undo.mockResolvedValue(undefined)
    api.status = { available: true, block: null }
    api.slots = []
    api.earliestStartDate = undefined
    api.searches = []
  })

  it('offers the way back in the status menu of an accepted appointment', async () => {
    await openMenu(order)

    expect(screen.getByTestId(UNDO_ITEM)).not.toHaveAttribute('data-disabled')
  })

  it('offers nothing for a walk-in order', async () => {
    await openMenu({ ...order, intakeUndoOffered: false })

    expect(screen.queryByTestId(UNDO_ITEM)).not.toBeInTheDocument()
  })

  it.each([
    ['a signature', { status: 'INTAKE' }, 'SIGNED', /bereits unterschrieben|already signed/i],
    ['started work', { status: 'IN_PROGRESS' }, null, /arbeit hat begonnen|work has started|work started/i],
  ])('locks the way back after %s and says why', async (_name, patch, block, reason) => {
    api.status = { available: true, block }
    await openMenu({ ...order, ...patch } as WorkshopOrder)

    expect(screen.getByTestId(UNDO_ITEM)).toHaveAttribute('data-disabled')
    expect(screen.getByTestId(UNDO_ITEM)).toHaveTextContent(reason)
  })

  it('offers new times when the old slot is taken and books the picked one', async () => {
    const slot = { bayId: 'bay-2', bayName: 'Lift 2', startAt: '2030-01-08T08:00:00Z', endAt: '2030-01-08T10:00:00Z' }
    api.slots = [slot]
    api.undo.mockRejectedValueOnce(bayTaken)
    render(<SlotHarness />)

    fireEvent.click(screen.getByText('take back'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Lift 2/ }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.undo).toHaveBeenLastCalledWith({ orderId: 'wo-1', slot: { bayId: 'bay-2', startAt: slot.startAt, endAt: slot.endAt } })
    expect(toast.success).toHaveBeenCalled()
  })

  it('asks for the times of this order and says why they start later (AUT-4239)', async () => {
    api.earliestStartDate = '2030-01-22'
    api.undo.mockRejectedValueOnce(bayTaken)
    render(<SlotHarness />)

    fireEvent.click(screen.getByText('take back'))

    expect(await screen.findByText(/22\.01\.2030/)).toHaveTextContent(/Widerrufsfrist|withdrawal period/)
    expect(api.searches).toContainEqual({ durationMinutes: 120, orderId: 'wo-1' })
  })

  it('says when no free time is left', async () => {
    api.undo.mockRejectedValueOnce(bayTaken)
    render(<SlotHarness />)

    fireEvent.click(screen.getByText('take back'))

    expect(await screen.findByText(/keine freie zeit|no free time/i)).toBeInTheDocument()
  })

  it('keeps the appointment from the cancel dialog instead of cancelling it', async () => {
    const run = vi.fn().mockResolvedValue(true)
    const { result } = renderHook(() => useWorkshopOrderCancel('wo-1', false, false, { order, run }))

    act(() => result.current.request())
    expect(result.current.keepAppointment?.checked).toBe(true)
    await act(() => result.current.confirm())

    expect(run).toHaveBeenCalled()
    expect(api.cancel).not.toHaveBeenCalled()
  })

  it('cancels when the appointment is given up', async () => {
    const run = vi.fn()
    const { result } = renderHook(() => useWorkshopOrderCancel('wo-1', false, false, { order, run }))

    act(() => result.current.request())
    act(() => result.current.keepAppointment?.onChange(false))
    act(() => result.current.reason.onReasonChange('CUSTOMER_CANCELLED'))
    await act(() => result.current.confirm())

    expect(api.cancel).toHaveBeenCalledWith({ id: 'wo-1', reason: 'CUSTOMER_CANCELLED' })
    expect(run).not.toHaveBeenCalled()
  })
})
