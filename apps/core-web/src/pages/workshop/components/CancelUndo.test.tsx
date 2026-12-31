import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import type { WorkshopOrder } from '@/api/types'
import { useWorkshopOrderCancel } from '../hooks/useWorkshopOrderCancel'
import { OrderStatusMenu } from './OrderStatusMenu'

const api = vi.hoisted(() => ({ cancel: vi.fn(), reopen: vi.fn(), role: 'ADMIN' as 'ADMIN' | 'TECH' }))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/api/workshop-intake-undo', () => ({ useIntakeUndoStatus: () => ({ data: undefined }) }))
vi.mock('@/api/workshop', () => ({
  useCancelWorkshopOrder: () => ({ mutateAsync: api.cancel, isPending: false }),
  useReopenCancelledOrder: () => ({ mutateAsync: api.reopen }),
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
  return { useAccess: () => accessForRole(api.role) }
})

const cancelled = { id: 'wo-1', status: 'CANCELLED', tasks: [], cancelReopenOffered: true } as unknown as WorkshopOrder
const REOPEN_ITEM = 'order-status-item-workOrder.reopenCancelled'

const renderMenu = (order: WorkshopOrder, onReopen = vi.fn()) =>
  render(
    <MemoryRouter>
      <OrderStatusMenu order={order} onRequestCancel={vi.fn()} onRequestAbort={vi.fn()} onRequestIntakeUndo={vi.fn()} onRequestReopenCancelled={onReopen} />
    </MemoryRouter>,
  )

describe('taking a cancellation back (AUT-4028)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.role = 'ADMIN'
    api.cancel.mockResolvedValue({})
    api.reopen.mockResolvedValue({
      conflicts: { bayName: null, appointmentPast: false, parts: [], estimateWithdrawn: false, customerNotified: false },
    })
  })

  it('offers only "Storno aufheben" in the status menu of a cancelled order', async () => {
    const onReopen = vi.fn()
    renderMenu(cancelled, onReopen)
    fireEvent.keyDown(screen.getByTestId('order-status-trigger'), { key: 'Enter' })

    fireEvent.click(await screen.findByTestId(REOPEN_ITEM))
    expect(onReopen).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('order-status-item-workOrder.cancel')).not.toBeInTheDocument()
  })

  it('keeps a plain badge without a way back', () => {
    renderMenu({ ...cancelled, cancelReopenOffered: false })

    expect(screen.queryByTestId('order-status-trigger')).not.toBeInTheDocument()
  })

  it('keeps a plain badge for a role that may not change the order', () => {
    api.role = 'TECH'
    renderMenu(cancelled)

    expect(screen.queryByTestId('order-status-trigger')).not.toBeInTheDocument()
  })

  it('sends reason and trimmed note and undoes from the toast', async () => {
    const { result } = renderHook(() => useWorkshopOrderCancel('wo-1'))
    act(() => result.current.request())
    act(() => result.current.reason.onReasonChange('OTHER'))
    act(() => result.current.reason.onNoteChange('  Auto verkauft  '))
    await act(() => result.current.confirm())

    expect(api.cancel).toHaveBeenCalledWith({ id: 'wo-1', reason: 'OTHER', note: 'Auto verkauft' })
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe('Rückgängig')
    await act(async () => options.action.onClick())
    expect(api.reopen).toHaveBeenCalledWith('wo-1')
  })

  it('cancels nothing without a reason', async () => {
    const { result } = renderHook(() => useWorkshopOrderCancel('wo-1'))
    act(() => result.current.request())
    await act(() => result.current.confirm())

    expect(api.cancel).not.toHaveBeenCalled()
  })
})
