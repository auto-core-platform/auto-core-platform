import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deNav from '../../../../../locales/de/nav.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PhonePunchSheet } from './PhonePunchSheet'

registerGermanUiForTests()

const apiMocks = vi.hoisted(() => ({ useHrMeClock: vi.fn(), usePunchClock: vi.fn() }))
vi.mock('@/api/hr', () => apiMocks)
vi.mock('@/components/hr/AttendancePunchBar', () => ({ AttendancePunchBar: () => null }))

const event = (type: string, occurredAt: string) => ({ id: `${type}-${occurredAt}`, type, occurredAt })

function renderSheet(clock: Record<string, unknown>, onOpenChange = vi.fn()) {
  apiMocks.useHrMeClock.mockReturnValue({ data: { timezone: 'Europe/Vienna', ...clock }, error: null })
  apiMocks.usePunchClock.mockReturnValue({ mutate: vi.fn(), isPending: false })
  render(
    <MemoryRouter>
      <PhonePunchSheet open onOpenChange={onOpenChange} />
    </MemoryRouter>,
  )
  return onOpenChange
}

const summary = { workMinutes: 432, pauseMinutes: 30, doctorMinutes: 0, runningSince: '2026-03-10T11:30:00Z' }

describe('PhonePunchSheet (AUT-3021)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows today work, break and the Kommen time of the running shift', () => {
    renderSheet({
      state: 'CLOCKED_IN',
      summary,
      todayEvents: [
        event('CLOCK_IN', '2026-03-10T03:00:00Z'),
        event('CLOCK_OUT', '2026-03-10T04:00:00Z'),
        event('CLOCK_IN', '2026-03-10T06:05:00Z'),
        event('PAUSE', '2026-03-10T11:00:00Z'),
        event('CLOCK_IN', '2026-03-10T11:30:00Z'),
      ],
    })

    expect(screen.getByTestId('punch-today').textContent).toBe('Heute 7:12 h · Pause 0:30 h, seit 07:05')
  })

  it('falls back to the running start for a shift over midnight', () => {
    renderSheet({ state: 'CLOCKED_IN', summary, todayEvents: [] })

    expect(screen.getByTestId('punch-today').textContent).toBe('Heute 7:12 h · Pause 0:30 h, seit 12:30')
  })

  it('names no start while clocked out and shows zero for a day without punches', () => {
    renderSheet({ state: 'CLOCKED_OUT', summary: { ...summary, workMinutes: 0, pauseMinutes: 0, runningSince: null }, todayEvents: [] })

    expect(screen.getByTestId('punch-today').textContent).toBe('Heute 0:00 h · Pause 0:00 h')
  })

  it('links to the own times and closes the sheet on the way', () => {
    const onOpenChange = renderSheet({ state: 'CLOCKED_OUT', summary, todayEvents: [] })
    const link = screen.getByRole('link', { name: deNav.phoneNav.myTimes })

    expect(link.getAttribute('href')).toBe('/mechanic/times')
    fireEvent.click(link)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('shows neither totals nor link when the clock cannot be loaded', () => {
    apiMocks.useHrMeClock.mockReturnValue({ data: undefined, error: new Error('boom') })
    apiMocks.usePunchClock.mockReturnValue({ mutate: vi.fn(), isPending: false })
    render(
      <MemoryRouter>
        <PhonePunchSheet open onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    expect(screen.getByText(deNav.phoneNav.punchUnavailable)).toBeTruthy()
    expect(screen.queryByTestId('punch-today')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
