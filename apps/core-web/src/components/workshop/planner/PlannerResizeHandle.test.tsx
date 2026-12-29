import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerResizeHandle } from './PlannerResizeHandle'

const at = (time: string) => Date.parse(`2026-08-21T${time}:00.000Z`)
// A 1000px lane whose short card is widened: 07:00–08:00 takes 600px, the two hours after it 200px each.
const axis = [
  { time: at('07:00'), at: 0 },
  { time: at('08:00'), at: 0.6 },
  { time: at('09:00'), at: 0.8 },
  { time: at('10:00'), at: 1 },
]
// Ends inside a column of the widened axis, at 300px of the lane.
const booking = plannerBooking('0070', '07:00', '07:30')

function renderHandle() {
  const onResize = vi.fn()
  render(
    <div data-planner-lane>
      <PlannerResizeHandle booking={booking} axis={axis} timezone="UTC" onResize={onResize} />
    </div>,
  )
  const handle = screen.getByTestId('planner-resize-0070')
  handle.parentElement!.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect
  return { handle, onResize }
}

/** jsdom drops the coordinates of pointer events; a mouse event of the same type keeps them. */
function pointer(element: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number) {
  fireEvent(element, new MouseEvent(type, { bubbles: true, clientX, button: 0 }))
}

describe('PlannerResizeHandle (AUT-4140)', () => {
  it('saves nothing on a click, also with a little jitter', () => {
    const { handle, onResize } = renderHandle()
    pointer(handle, 'pointerdown', 295)
    pointer(handle, 'pointerup', 295)
    pointer(handle, 'pointerdown', 295)
    pointer(handle, 'pointerup', 298)
    expect(onResize).not.toHaveBeenCalled()
  })

  it('saves the end it shows, measured along the timeline from the real edge', () => {
    const { handle, onResize } = renderHandle()
    pointer(handle, 'pointerdown', 295)
    // 400px right of the grab point: the edge moves from 300px to 700px, which is 08:30.
    pointer(handle, 'pointermove', 695)
    expect(handle.textContent).toBe('bis 08:30')
    pointer(handle, 'pointerup', 695)
    expect(onResize).toHaveBeenCalledWith(booking, '2026-08-21T08:30:00.000Z')
  })
})
