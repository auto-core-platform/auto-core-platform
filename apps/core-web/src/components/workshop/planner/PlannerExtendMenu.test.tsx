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
        <PlannerExtendMenu booking={booking} dayEnd={null} style={{}} timezone="Europe/Vienna" />
      </PlannerExtendContext.Provider>,
    )
    const trigger = screen.getByTestId(`planner-extend-${booking.orderId}`)
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '+30 Min' }))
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
        <PlannerExtendMenu booking={booking} dayEnd={null} style={{}} timezone="Europe/Vienna" />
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
        <PlannerExtendMenu booking={booking} dayEnd={null} style={{}} timezone="Europe/Vienna" />
      </PlannerExtendContext.Provider>,
    )
    const trigger = screen.getByTestId(`planner-extend-${booking.orderId}`)
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' })
    await screen.findByRole('menuitem', { name: '+30 Min' })
    expect(screen.queryByRole('menuitem', { name: /\+1 Tag/ })).toBeNull()
  })
})

function openMenu(
  overrides: Parameters<typeof plannerBooking>[3] = {},
  end = '10:00',
) {
  const extend = vi.fn()
  const booking = plannerBooking('0055', '08:00', end, overrides)
  render(
    <PlannerExtendContext.Provider value={extend}>
      <PlannerExtendMenu booking={booking} dayEnd={null} style={{}} timezone="Europe/Vienna" />
    </PlannerExtendContext.Provider>,
  )
  const trigger = screen.getByTestId(`planner-extend-${booking.orderId}`)
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' })
  return { extend, booking, trigger }
}

describe('PlannerExtendMenu "Dauer ändern" (AUT-4140)', () => {
  it('is titled "Dauer ändern" and shortens by 30 minutes', async () => {
    const { extend, booking, trigger } = openMenu()
    expect(trigger.getAttribute('aria-label')).toBe('Dauer von WO-2026-0055 ändern')
    await screen.findByText('Dauer ändern')
    fireEvent.click(screen.getByRole('menuitem', { name: '−30 Min' }))
    expect(extend).toHaveBeenCalledWith(booking, '2026-08-21T09:30:00.000Z')
  })

  it('disables shortening at the minimum duration and says so', async () => {
    openMenu({}, '08:30')
    const item = await screen.findByRole('menuitem', { name: '−30 Min (mind. 30 Min)' })
    expect(item.getAttribute('aria-disabled')).toBe('true')
  })

  it('disables shortening for a running order and says so', async () => {
    openMenu({ status: 'IN_PROGRESS' })
    const item = await screen.findByRole('menuitem', { name: '−30 Min (läuft)' })
    expect(item.getAttribute('aria-disabled')).toBe('true')
  })

  it('saves a typed end from "Ende wählen" and explains why it cannot', async () => {
    const { extend, booking } = openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Ende wählen' }))
    const save = await screen.findByRole('button', { name: 'Ende speichern' })
    expect(save).toHaveProperty('disabled', true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Neues Ende wählen')
    const time = screen.getByLabelText(/Endzeit/)
    fireEvent.change(time, { target: { value: '10:15' } })
    fireEvent.blur(time)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Mindestens 30 Minuten')
    fireEvent.change(time, { target: { value: '13:00' } })
    fireEvent.blur(time)
    fireEvent.click(save)
    expect(extend).toHaveBeenCalledWith(booking, '2026-08-21T11:00:00.000Z')
    expect(screen.queryByTestId('planner-end-dialog')).toBeNull()
  })
})

describe('PlannerExtendMenu overdue check-in order (AUT-4140)', () => {
  it('does not offer "−30 Min": the card ends at closing time, not at the planned end', async () => {
    const { extend } = openMenu(
      {
        status: 'INTAKE',
        occupancyKind: 'OVERDUE_ON_FLOOR',
        plannedStartAt: '2026-08-21T06:00:00.000Z',
        overdueSince: '2026-08-21T08:00:00.000Z',
      },
      '15:00',
    )
    const item = await screen.findByRole('menuitem', { name: '−30 Min (überfällig)' })
    expect(item.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(item)
    expect(extend).not.toHaveBeenCalled()
  })
})
