import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { BookingRequestItem } from '@/api/online-booking'
import { useWorkshopFreeSlots } from '@/api/workshop-free-slots'
import { RescheduleSlotPicker } from './RescheduleSlotPicker'

vi.mock('@/api/workshop-free-slots', () => ({
  useWorkshopFreeSlots: vi.fn(() => ({ isError: false, data: undefined })),
}))

/** Held 08:00-14:00 Vienna over a 12:00-13:00 break: 5 hours of work. */
const request = {
  slotStartAt: '2026-12-10T07:00:00.000Z',
  slotEndAt: '2026-12-10T13:00:00.000Z',
  workMinutes: 300,
} as BookingRequestItem

describe('RescheduleSlotPicker (AUT-3440)', () => {
  it('pre-fills and searches the work length, not the window with the break', () => {
    render(<RescheduleSlotPicker request={request} selected={null} onSelect={vi.fn()} />)

    expect(screen.getByRole('textbox', { name: /Dauer|Stunden|Hours|Duration/i })).toHaveValue('5')
    expect(useWorkshopFreeSlots).toHaveBeenLastCalledWith({ durationMinutes: 300 })
  })
})
