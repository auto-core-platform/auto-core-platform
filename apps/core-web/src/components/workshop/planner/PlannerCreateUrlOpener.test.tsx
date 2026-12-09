import { cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlannerCreateUrlOpener } from './PlannerCreateUrlOpener'

afterEach(cleanup)

function renderOpener(url: string) {
  const setPrefill = vi.fn()
  const setOpen = vi.fn()
  render(
    <MemoryRouter initialEntries={[url]}>
      <PlannerCreateUrlOpener setPrefill={setPrefill} setOpen={setOpen} />
    </MemoryRouter>,
  )
  return { setPrefill, setOpen }
}

describe('PlannerCreateUrlOpener', () => {
  it('opens the sheet with bay and window from a free-slot link', () => {
    const { setPrefill, setOpen } = renderOpener(
      '/workshop/planner?action=create&bayId=bay-2&start=2026-12-08T07:00:00.000Z&end=2026-12-08T10:00:00.000Z',
    )
    expect(setPrefill).toHaveBeenCalledWith({
      bayId: 'bay-2',
      scheduledStartAt: '2026-12-08T07:00:00.000Z',
      scheduledEndAt: '2026-12-08T10:00:00.000Z',
    })
    expect(setOpen).toHaveBeenCalledWith(true)
  })

  it('opens a blank sheet for the plain create link', () => {
    const { setPrefill, setOpen } = renderOpener('/workshop/planner?action=create')
    expect(setPrefill).toHaveBeenCalledWith(null)
    expect(setOpen).toHaveBeenCalledWith(true)
  })
})

describe('PlannerCreateUrlOpener vehicle prefill', () => {
  it('passes vehicleId and reason from the URL', () => {
    const { setPrefill, setOpen } = renderOpener(
      '/workshop/planner?action=create&vehicleId=veh-9&reason=Gew%C3%A4hrleistungs-Check',
    )
    expect(setPrefill).toHaveBeenCalledWith({ vehicleId: 'veh-9', reportedProblem: 'Gewährleistungs-Check' })
    expect(setOpen).toHaveBeenCalledWith(true)
  })
})
