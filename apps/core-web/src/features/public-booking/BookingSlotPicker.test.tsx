import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BookingSlotPicker } from './BookingSlotPicker'

const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
const startAt = `${day}T10:00:00.000Z`

function renderPicker(slot: { startAt: string; endAt: string; bringAt?: string }) {
  render(
    <BookingSlotPicker
      state={{ status: 'ready', slots: [slot] }}
      range={{ from: day, to: day, chunks: [] }}
      now={new Date()}
      timezone="UTC"
      selected={startAt}
      onSelect={vi.fn()}
      onRetry={vi.fn()}
    />,
  )
}

describe('BookingSlotPicker bring time (AUT-4622)', () => {
  it('names the time the car is due for the chosen start', () => {
    renderPicker({ startAt, endAt: `${day}T11:00:00.000Z`, bringAt: `${day}T07:30:00.000Z` })
    expect(screen.getByRole('status')).toHaveTextContent('07:30')
  })

  it('adds nothing when the car is due at the start', () => {
    renderPicker({ startAt, endAt: `${day}T11:00:00.000Z` })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
