import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerOverlapNotice } from './PlannerOverlapNotice'

const warning = (orderId: string) => ({
  type: 'MECHANIC_OVERLAP' as const,
  orderId,
  orderNumber: `WO-2026-${orderId}`,
  mechanicName: 'Lukas Hofer',
})
const flagged = [
  { ...plannerBooking('0012', '13:00', '15:00'), warnings: [warning('0014')] },
  { ...plannerBooking('0014', '13:00', '16:00'), warnings: [warning('0012')] },
]

describe('PlannerOverlapNotice', () => {
  it('WHEN a mechanic is double-booked THEN it shows the count and jumps to the day in week view', () => {
    const onShowDay = vi.fn()
    render(<PlannerOverlapNotice bookings={flagged} viewMode="week" timezone="Europe/Vienna" onShowDay={onShowDay} />)

    expect(screen.getByTestId('planner-overlap-notice')).toHaveTextContent('1 Überbuchung')
    fireEvent.click(screen.getByRole('button', { name: 'Anzeigen' }))

    expect(onShowDay).toHaveBeenCalledWith('2026-08-21')
  })

  it('WHEN no booking is flagged THEN nothing is rendered', () => {
    render(
      <PlannerOverlapNotice
        bookings={[plannerBooking('0001', '08:00', '09:00')]}
        viewMode="day"
        timezone="Europe/Vienna"
        onShowDay={vi.fn()}
      />,
    )

    expect(screen.queryByTestId('planner-overlap-notice')).toBeNull()
  })
})
