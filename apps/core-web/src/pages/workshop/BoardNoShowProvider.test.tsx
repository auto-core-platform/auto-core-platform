import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as workshopApi from '@/api/workshop'
import * as noticeApi from '@/api/workshop-reschedule-notice'
import * as locationsApi from '@/api/locations'
import * as cancellationApi from '@/api/part-cancellations'
import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { BoardNoShowMenu } from '@/components/workshop/BoardNoShowMenu'
import { BoardNoShowProvider } from './BoardNoShowProvider'
import * as scheduleHook from './hooks/useWorkshopOrderSchedule'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop')
vi.mock('@/api/workshop-reschedule-notice')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('./hooks/useWorkshopOrderSchedule')
vi.mock('@/api/locations')
vi.mock('@/api/part-cancellations')
vi.mock('@/components/workshop/reschedule/MoveAppointmentDialog', () => ({
  MoveAppointmentDialog: ({ target }: { target: { orderId: string } | null }) =>
    target ? <p>move dialog {target.orderId}</p> : null,
}))
vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({
  WorkshopOrderIntakeDialog: (props: { scheduledOrderId: string; initialVehicleId: string }) => (
    <p>
      intake dialog {props.scheduledOrderId} {props.initialVehicleId}
    </p>
  ),
}))

const order = { id: 'o1', status: 'SCHEDULED', vehicle: { id: 'v1' }, tasks: [] }
const cancelOrder = vi.fn()

function renderMenu(role: Parameters<typeof accessForRole>[0] = 'ADMIN', only?: Array<Parameters<Access['permissions']['has']>[0]>) {
  const access = accessForRole(role)
  accessMock.current = only ? { ...access, permissions: new Set(only) } : access
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route
            path="/"
            element={
              <BoardNoShowProvider>
                <BoardNoShowMenu orderId="o1" orderNumber="WO-1" />
              </BoardNoShowProvider>
            }
          />
          <Route path="/workshop/orders/:id" element={<p>order page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openMenu = () => fireEvent.keyDown(screen.getByTestId('order-no-show-menu-o1'), { key: 'Enter' })
const choose = (action: 'move' | 'arrived' | 'cancel') => {
  openMenu()
  fireEvent.click(screen.getByTestId(`order-no-show-${action}`))
}

describe('no-show card menu (AUT-3766)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isError: false } as never)
    vi.mocked(noticeApi.useRecordRescheduleNotice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(noticeApi.useRescheduleNoticeStatus).mockReturnValue({ data: undefined, isFetchedAfterMount: false } as never)
    vi.mocked(scheduleHook.useWorkshopOrderSchedule).mockReturnValue({ moveTarget: { orderId: 'o1' } } as never)
    vi.mocked(workshopApi.useCancelWorkshopOrder).mockReturnValue({ mutateAsync: cancelOrder, isPending: false } as never)
    vi.mocked(workshopApi.useReopenCancelledOrder).mockReturnValue({ mutateAsync: vi.fn() } as never)
    vi.mocked(workshopApi.useWorkshopOrderCancelPreview).mockReturnValue({ data: { stagedParts: [] }, isLoading: false, isError: false } as never)
    vi.mocked(locationsApi.useLocations).mockReturnValue({ data: [], isLoading: false } as never)
    vi.mocked(cancellationApi.useOnOrderParts).mockReturnValue({ data: [] } as never)
    vi.mocked(cancellationApi.useSendCancellationWish).mockReturnValue({ mutateAsync: vi.fn() } as never)
  })
  afterEach(cleanup)

  it.each([
    ['move', 'move dialog o1'],
    ['arrived', 'intake dialog o1 v1'],
  ] as const)('WHEN "%s" is chosen THEN its dialog opens on the board', (action, text) => {
    renderMenu()
    choose(action)

    expect(screen.getByText(text)).toBeVisible()
  })

  it('WHEN "cancel" is chosen and confirmed THEN the order is cancelled and the confirmation closes', async () => {
    renderMenu()
    choose('cancel')
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toBeVisible()

    fireEvent.click(within(dialog).getByRole('button', { name: /^(Cancel order|Auftrag stornieren|Stornieren)$/ }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(cancelOrder).toHaveBeenCalledWith({ id: 'o1', reason: 'NO_SHOW' })
  })

  it('WHEN a refetch of the loaded order fails THEN the open dialog stays', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isError: true } as never)
    renderMenu()
    choose('arrived')

    expect(screen.getByText('intake dialog o1 v1')).toBeVisible()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('WHEN there is no booked bay or window THEN "new appointment" leads to the order page', () => {
    vi.mocked(scheduleHook.useWorkshopOrderSchedule).mockReturnValue({ moveTarget: null } as never)
    renderMenu()
    choose('move')

    expect(screen.getByText('order page')).toBeVisible()
  })

  it('WHEN the order cannot be loaded THEN an error is shown and no dialog opens', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: undefined, isError: true } as never)
    renderMenu()
    choose('cancel')

    expect(toast.error).toHaveBeenCalledOnce()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('shows no menu to a role that may neither change, accept nor cancel', () => {
    renderMenu('TECH')

    expect(screen.queryByTestId('order-no-show-menu-o1')).toBeNull()
  })

  it('offers only the actions the permissions allow', () => {
    renderMenu('ADMIN', ['workshop.order.create'])
    openMenu()

    expect(screen.getByTestId('order-no-show-arrived')).toBeVisible()
    expect(screen.queryByTestId('order-no-show-move')).toBeNull()
    expect(screen.queryByTestId('order-no-show-cancel')).toBeNull()
  })
})
