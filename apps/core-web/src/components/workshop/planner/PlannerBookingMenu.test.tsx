import type { PlannerBooking } from '@/api/workshop'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { NO_ACCESS, type Access } from '@/access/access'
import { PlannerBookingBlock } from './PlannerBookingBlock'
import { PlannerBusyMechanicDialog } from './PlannerBookingAssign'
import { PlannerMechanicContext } from './planner-mechanic-context'
import { PlannerRescheduleNoticeContext } from './planner-reschedule-notice'
import { PlannerMoveAppointmentContext } from './planner-move-appointment'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { toast } from 'sonner'
import * as handoverPrompt from '@/features/actions/board-handover-prompt'

vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
let mockAccess: Access
vi.mock('@/access/use-access', () => ({ useAccess: () => mockAccess }))
vi.mock('@/access/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/access/access')>()),
  can: (access: Access, permission: string) => access.permissions.has(permission as never),
}))

const mutateAsync = vi.fn()
const booking = { ...plannerBooking('0010', '08:00', '09:00'), mechanicId: 'm-away', mechanicName: 'Florian' }
const context = {
  bookings: [booking],
  employeesAway: [
    { employeeId: 'm-away', name: 'Florian', startOn: '2026-08-21', endOn: '2026-08-22', leaveId: 'l1' },
  ],
  openings: [5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
  holidays: [],
  timezone: 'Europe/Vienna',
}

/** Another order of Lukas during the slot of the card. */
const overlap = { ...plannerBooking('0011', '08:00', '11:00'), mechanicId: 'm-free', mechanicName: 'Lukas' }

function renderBlock(
  permissions: string[],
  options: {
    others?: PlannerBooking[]
    notInformed?: boolean
    status?: PlannerBooking['status']
    onInform?: (target: unknown) => void
    dayPart?: 'MORNING' | 'AFTERNOON'
    onMove?: (target: unknown, timezone: string) => void
  } = {},
) {
  mockAccess = { ...NO_ACCESS, ready: true, permissions: new Set(permissions) } as unknown as Access
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route
            path="/"
            element={
              <PlannerRescheduleNoticeContext.Provider value={options.onInform}>
              <PlannerMoveAppointmentContext.Provider value={options.onMove}>
                <PlannerMechanicContext.Provider
                  value={{ ...context, bookings: [...context.bookings, ...(options.others ?? [])], employeesAway: context.employeesAway.map((row) => ({ ...row, dayPart: options.dayPart })) }}
                >
                  <PlannerBookingBlock
                    timezone="Europe/Vienna"
                    booking={{ ...booking, customerNotInformed: options.notInformed, status: options.status ?? booking.status }}
                  />
                </PlannerMechanicContext.Provider>
              </PlannerMoveAppointmentContext.Provider>
              </PlannerRescheduleNoticeContext.Provider>
            }
          />
          <Route path="/workshop/orders/:id" element={<p>order page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openMenu = () => fireEvent.keyDown(screen.getByTestId('planner-booking-menu-0010'), { key: 'Enter' })

describe('PlannerBookingMenu', () => {
  afterEach(() => vi.useRealTimers())
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue({})
    vi.mocked(workshopApi.useAssignBoard).mockReturnValue({ mutateAsync, isPending: false } as never)
    vi.mocked(workshopApi.useWorkshopResources).mockReturnValue({
      data: {
        bays: [],
        mechanics: [
          { id: 'm-away', name: 'Florian', role: 'MECHANIC', isActive: true, sortOrder: 1 },
          { id: 'm-free', name: 'Lukas', role: 'MECHANIC', isActive: true, sortOrder: 2 },
        ],
      },
    } as never)
  })
  afterEach(cleanup)

  it('reassigns the mechanic in place and shows absence per mechanic', async () => {
    renderBlock(['workshop.board.read', 'workshop.board.assign'])
    openMenu()

    const away = await screen.findByTestId('planner-mechanic-option-m-away')
    expect(away).toHaveAttribute('data-disabled')
    expect(away).toHaveTextContent(/Abwesend|Away/)
    expect(screen.getByTestId('planner-mechanic-option-m-free')).toHaveTextContent(/8:00/)

    fireEvent.click(screen.getByTestId('planner-mechanic-option-m-free'))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ orderId: '0010', mechanicId: 'm-free', expectedMechanicId: 'm-away' }))
    expect(screen.queryByText('order page')).toBeNull()
  })

  // The booking runs 08:00–09:00Z, which is before noon in Vienna.
  it.each([
    ['MORNING', true],
    ['AFTERNOON', false],
  ] as const)('blocks a mechanic with %s leave only when it overlaps the booking (AUT-3083)', async (dayPart, blocked) => {
    renderBlock(['workshop.board.read', 'workshop.board.assign'], { dayPart })
    openMenu()

    const option = await screen.findByTestId('planner-mechanic-option-m-away')
    expect(option.hasAttribute('data-disabled')).toBe(blocked)
  })

  const assigner = ['workshop.board.read', 'workshop.board.assign']

  it('AUT-4124: WHEN a mechanic is booked at that time THEN they are listed last with the booked times', async () => {
    renderBlock(assigner, { others: [overlap], dayPart: 'AFTERNOON' })
    openMenu()

    expect(await screen.findByTestId('planner-mechanic-option-m-free')).toHaveTextContent(
      /(belegt|booked) 10:00–13:00/,
    )
    const ids = screen.getAllByTestId(/^planner-mechanic-option-/).map((node) => node.dataset.testid)
    expect(ids).toEqual(['planner-mechanic-option-m-away', 'planner-mechanic-option-m-free'])
  })

  it('AUT-4124: WHEN a booked mechanic is picked THEN it asks first and assigns only after confirming', async () => {
    renderBlock(assigner, { others: [overlap] })
    openMenu()
    fireEvent.click(await screen.findByTestId('planner-mechanic-option-m-free'))

    const dialog = await screen.findByTestId('planner-busy-mechanic-dialog')
    expect(dialog).toHaveTextContent(overlap.orderNumber)
    expect(mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /^(Assign anyway|Trotzdem zuweisen)$/ }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ orderId: '0010', mechanicId: 'm-free', expectedMechanicId: 'm-away' }))
    expect(screen.queryByTestId('planner-busy-mechanic-dialog')).toBeNull()
    expect(screen.queryByText('order page')).toBeNull()
  })

  it('AUT-4124: WHEN the question is cancelled THEN nothing is assigned', async () => {
    renderBlock(assigner, { others: [overlap] })
    openMenu()
    fireEvent.click(await screen.findByTestId('planner-mechanic-option-m-free'))
    fireEvent.click(await screen.findByRole('button', { name: /^(Cancel|Abbrechen)$/ }))

    expect(screen.queryByTestId('planner-busy-mechanic-dialog')).toBeNull()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it.each([
    ['a mechanic is assigned', () => screen.getByTestId('planner-mechanic-option-m-free'), /Lukas (assigned|zugewiesen)/, 'm-free'],
    ['the assignment is removed', () => screen.getByText(/Zuweisung entfernen|Remove assignment/), /Florian (removed|entfernt)/, null],
  ] as const)('AUT-4124: WHEN %s THEN the toast names them and undo restores the previous one', async (_name, entry, message, mechanicId) => {
    renderBlock(assigner)
    openMenu()
    await screen.findByTestId('planner-mechanic-option-m-free')
    fireEvent.click(entry())

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(message), expect.anything()))
    const action = vi.mocked(toast.success).mock.calls[0]![1]!.action as { label: string; onClick: () => void }
    expect(action.label).toMatch(/Undo|Rückgängig/)
    action.onClick()

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenLastCalledWith({ orderId: '0010', mechanicId: 'm-away', expectedMechanicId: mechanicId }),
    )
  })

  it('AUT-4124: WHEN the current, double-booked mechanic is picked THEN nothing is asked or changed', async () => {
    renderBlock(assigner, { others: [{ ...overlap, mechanicId: 'm-away' }], dayPart: 'AFTERNOON' })
    openMenu()
    fireEvent.click(await screen.findByTestId('planner-mechanic-option-m-away'))

    expect(screen.queryByTestId('planner-busy-mechanic-dialog')).toBeNull()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('AUT-4124: WHEN the question is pressed with mouse or finger THEN the card behind gets no drag start', () => {
    const reachedCard = vi.fn()
    render(
      <div role="presentation" onMouseDown={reachedCard} onTouchStart={reachedCard} onPointerDown={reachedCard}>
        <PlannerBusyMechanicDialog
          booking={booking}
          timezone="Europe/Vienna"
          state={{
            asking: { id: 'm-free', name: 'Lukas', away: false, orderCount: 1, remainingMinutes: 300, busy: overlap },
            confirm: vi.fn(),
            cancel: vi.fn(),
          }}
        />
      </div>,
    )

    for (const button of screen.getAllByRole('button')) {
      fireEvent.mouseDown(button)
      fireEvent.touchStart(button)
      fireEvent.pointerDown(button)
    }

    expect(reachedCard).not.toHaveBeenCalled()
  })

  it('AUT-4124: WHEN an assignment is undone THEN the toast names the restored mechanic', async () => {
    renderBlock(assigner)
    openMenu()
    fireEvent.click(await screen.findByTestId('planner-mechanic-option-m-free'))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    ;(vi.mocked(toast.success).mock.calls[0]![1]!.action as unknown as { onClick: () => void }).onClick()

    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith(expect.stringMatching(/Florian (assigned|zugewiesen)/)))
  })

  it('removes the assignment', async () => {
    renderBlock(['workshop.board.read', 'workshop.board.assign'])
    openMenu()

    fireEvent.click(await screen.findByText(/Zuweisung entfernen|Remove assignment/))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ orderId: '0010', mechanicId: null, expectedMechanicId: 'm-away' }))
  })

  it('reports a failed assignment', async () => {
    mutateAsync.mockRejectedValue(new Error('boom'))
    renderBlock(['workshop.board.read', 'workshop.board.assign'])
    openMenu()

    fireEvent.click(await screen.findByTestId('planner-mechanic-option-m-free'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String)))
  })

  it('names the target mechanic in the handover confirmation', async () => {
    const ask = vi.spyOn(handoverPrompt, 'askBoardHandover').mockResolvedValue(null)
    mutateAsync.mockRejectedValueOnce({
      data: { code: 'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED' },
    })
    renderBlock(['workshop.board.read', 'workshop.board.assign'])
    openMenu()

    fireEvent.click(await screen.findByTestId('planner-mechanic-option-m-free'))

    await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.objectContaining({ toName: 'Lukas' })))
    ask.mockRestore()
  })

  it('opens the order from the menu', async () => {
    renderBlock(['workshop.board.read', 'workshop.board.assign'])
    openMenu()

    fireEvent.click(await screen.findByText(/Auftrag öffnen|Open order/))

    expect(await screen.findByText('order page')).toBeVisible()
  })

  it('offers no mechanic list without the assign permission', async () => {
    renderBlock(['workshop.board.read'])
    openMenu()

    await screen.findByText(/Auftrag öffnen|Open order/)
    expect(screen.queryByTestId('planner-mechanic-option-m-free')).toBeNull()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('offers to inform a customer who is not yet told about the move (AUT-2078)', async () => {
    const onInform = vi.fn()
    renderBlock(['workshop.order.update'], { notInformed: true, onInform })
    openMenu()

    fireEvent.click(await screen.findByTestId('planner-inform-customer-0010'))

    expect(onInform).toHaveBeenCalledWith({ orderId: '0010', orderNumber: 'WO-2026-0010', customerName: null })
  })

  it('hides the inform action once the order left SCHEDULED, even with an old marker (AUT-2649)', async () => {
    renderBlock(['workshop.order.update'], { notInformed: true, status: 'INTAKE', onInform: vi.fn() })
    openMenu()
    await screen.findByText(/Auftrag öffnen|Open order/)
    expect(screen.queryByTestId('planner-inform-customer-0010')).toBeNull()
  })

  it('hides the inform action once the customer is told or without update permission', async () => {
    renderBlock(['workshop.order.update'], { notInformed: false, onInform: vi.fn() })
    openMenu()
    await screen.findByText(/Auftrag öffnen|Open order/)
    expect(screen.queryByTestId('planner-inform-customer-0010')).toBeNull()
    cleanup()

    renderBlock(['workshop.board.read'], { notInformed: true, onInform: vi.fn() })
    openMenu()
    await screen.findByText(/Auftrag öffnen|Open order/)
    expect(screen.queryByTestId('planner-inform-customer-0010')).toBeNull()
  })

  it('AUT-3766: WHEN the customer did not come THEN the move entry reads "new appointment" and the peek offers it', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.parse(booking.scheduledStartAt) + 30 * 60_000) })
    const onMove = vi.fn()
    renderBlock(['workshop.order.update'], { onMove, status: 'SCHEDULED' })
    openMenu()
    expect(screen.getByTestId('planner-move-appointment-0010')).toHaveTextContent(/^(New appointment|Neuer Termin)$/)
    cleanup()

    renderBlock(['workshop.order.update'], { onMove, status: 'SCHEDULED' })
    fireEvent.click(screen.getByText(booking.orderNumber))
    fireEvent.click(screen.getByTestId('planner-peek-move-0010'))
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ orderId: booking.orderId }), 'Europe/Vienna')
    cleanup()

    renderBlock(['workshop.board.read'], { onMove, status: 'SCHEDULED' })
    fireEvent.click(screen.getByText(booking.orderNumber))
    expect(screen.queryByTestId('planner-peek-move-0010')).toBeNull()
  })

  it('AUT-4118: offers "Termin verschieben" for a planned order to members who may update it', () => {
    const onMove = vi.fn()
    renderBlock(['workshop.order.update'], { onMove })
    openMenu()
    fireEvent.click(screen.getByTestId('planner-move-appointment-0010'))
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ orderId: '0010' }), 'Europe/Vienna')
  })

  it.each([
    ['without the update permission', [], 'SCHEDULED'],
    ['for a running order', ['workshop.order.update'], 'IN_PROGRESS'],
  ] as const)('AUT-4118: hides "Termin verschieben" %s', (_name, permissions, status) => {
    renderBlock([...permissions], { onMove: vi.fn(), status })
    openMenu()
    expect(screen.queryByTestId('planner-move-appointment-0010')).not.toBeInTheDocument()
  })
})
