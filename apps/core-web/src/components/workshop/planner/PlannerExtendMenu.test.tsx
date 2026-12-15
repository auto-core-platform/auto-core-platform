import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerExtendMenu } from './PlannerExtendMenu'
import { PlannerExtendContext } from './planner-extend'

describe('PlannerExtendMenu overdue running order (AUT-2409)', () => {
  it('still offers the extend trigger and extends from now, not from closing time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T09:00:00.000Z'))
    const extend = vi.fn()
    const booking = {
      ...plannerBooking('0053', '08:00', '17:00'),
      status: 'IN_PROGRESS' as const,
      occupancyKind: 'OVERDUE_ON_FLOOR' as const,
      overdueSince: '2026-12-08T10:00:00.000Z',
    }
    render(
      <PlannerExtendContext.Provider value={extend}>
        <PlannerExtendMenu booking={booking} dayEnd={null} style={{}} />
      </PlannerExtendContext.Provider>,
    )
    const trigger = screen.getByTestId(`planner-extend-${booking.orderId}`)
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: /plus30|30/ }))
    expect(extend).toHaveBeenCalledWith(booking, '2026-12-09T09:30:00.000Z')
    vi.useRealTimers()
  })
})

describe('PlannerExtendMenu running order (AUT-2410)', () => {
  it('offers +1 day for a running order and moves the end by 24 h', async () => {
    const extend = vi.fn()
    const booking = { ...plannerBooking('0053', '08:00', '10:00'), status: 'IN_PROGRESS' as const }
    render(
      <PlannerExtendContext.Provider value={extend}>
        <PlannerExtendMenu booking={booking} dayEnd={null} style={{}} />
      </PlannerExtendContext.Provider>,
    )
    const trigger = screen.getByTestId(`planner-extend-${booking.orderId}`)
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: /\+1 Tag/ }))
    expect(extend).toHaveBeenCalledWith(
      booking,
      new Date(Date.parse(booking.scheduledEndAt) + 24 * 3_600_000).toISOString(),
    )
  })

  it('does not offer +1 day for a planned order', async () => {
    const booking = { ...plannerBooking('0054', '08:00', '10:00'), status: 'SCHEDULED' as const }
    render(
      <PlannerExtendContext.Provider value={vi.fn()}>
        <PlannerExtendMenu booking={booking} dayEnd={null} style={{}} />
      </PlannerExtendContext.Provider>,
    )
    const trigger = screen.getByTestId(`planner-extend-${booking.orderId}`)
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' })
    await screen.findByRole('menuitem', { name: /30 Min/ })
    expect(screen.queryByRole('menuitem', { name: /\+1 Tag/ })).toBeNull()
  })
})
