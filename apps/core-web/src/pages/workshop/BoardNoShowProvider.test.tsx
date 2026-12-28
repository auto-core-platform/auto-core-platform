import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as workshopApi from '@/api/workshop'
import * as noticeApi from '@/api/workshop-reschedule-notice'
import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { BoardNoShowMenu } from '@/components/workshop/BoardNoShowMenu'
import { BoardNoShowProvider } from './BoardNoShowProvider'
import * as cancelHook from './hooks/useWorkshopOrderCancel'
import * as scheduleHook from './hooks/useWorkshopOrderSchedule'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop')
vi.mock('@/api/workshop-reschedule-notice')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('./hooks/useWorkshopOrderSchedule')
vi.mock('./hooks/useWorkshopOrderCancel')
vi.mock('./components/OrderCancelDialog', () => ({ OrderCancelDialog: () => <p>cancel dialog</p> }))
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
    vi.mocked(scheduleHook.useWorkshopOrderSchedule).mockReturnValue({ moveTarget: { orderId: 'o1' } } as never)
    vi.mocked(cancelHook.hasOrderStagedParts).mockReturnValue(false)
    vi.mocked(cancelHook.useWorkshopOrderCancel).mockReturnValue({ open: true } as never)
  })
  afterEach(cleanup)

  it.each([
    ['move', 'move dialog o1'],
    ['arrived', 'intake dialog o1 v1'],
    ['cancel', 'cancel dialog'],
  ] as const)('WHEN "%s" is chosen THEN its dialog opens on the board', (action, text) => {
    renderMenu()
    choose(action)

    expect(screen.getByText(text)).toBeVisible()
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
    expect(screen.queryByText('cancel dialog')).toBeNull()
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
