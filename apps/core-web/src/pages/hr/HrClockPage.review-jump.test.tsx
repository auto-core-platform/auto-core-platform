import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { addLocalDays, formatLocalDateInZone } from '@/lib/format'
import { registerGermanUiForTests } from '@/test/german-ui'
import deHr from '../../../../../locales/de/hr.json'
import HrClockPage from './HrClockPage'

registerGermanUiForTests()

/** Longer than the 200 ms after which the entries table shows its skeleton. */
const DELAY_MS = 300
const ZONE = 'Europe/Vienna'

const state = vi.hoisted(() => ({ events: [] as { id: string }[], pastDay: '' }))
const result = (data: unknown) => ({ data, error: null, isLoading: false })

/** The past day alone arrives late, like a request for a day that is not cached yet. */
function useDelayedAttendance(from: string, to: string) {
  const late = from === state.pastDay && to === state.pastDay
  const [arrived, setArrived] = useState<string | null>(null)
  useEffect(() => {
    if (!late) return
    const timer = setTimeout(() => setArrived(from), DELAY_MS)
    return () => clearTimeout(timer)
  }, [late, from])
  const isLoading = late && arrived !== from
  return { data: isLoading ? undefined : state.events, error: null, isLoading }
}

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/employees', () => ({
  useEmployees: () => result({ data: [{ id: 'emp-1', name: 'Grace Hopper', isActive: true }] }),
}))
vi.mock('@/api/hr-attendance-rules', () => ({ useAttendanceHints: () => ({ data: undefined, error: null }) }))
vi.mock('@/api/hr-attendance-requests', () => ({
  useMyAttendanceRequests: () => result([]),
  usePendingAttendanceRequests: () => result([]),
  useMyAttendanceEntries: () => result([]),
  useCreateAttendanceRequest: () => ({ mutate: vi.fn(), isPending: false }),
  useDecideAttendanceRequest: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: undefined }),
}))
vi.mock('@/api/hr', () => ({
  useHrAttendanceHomeSites: () => ({ data: undefined, isLoading: false }),
  useHrMe: () => result({ employee: { id: 'emp-1', name: 'Grace Hopper' }, timezone: ZONE }),
  useHrMeClock: () => result({ state: 'CLOCKED_OUT', timezone: ZONE, lastEvent: null, todayEvents: [] }),
  useHrEmployeeClock: () => result(undefined),
  usePunchClock: () => ({ mutate: vi.fn(), isPending: false }),
  usePunchEmployeeClock: () => ({ mutate: vi.fn(), isPending: false }),
  useConfirmAttendanceReview: () => ({ mutate: vi.fn(), isPending: false }),
  useHrAttendance: (from: string, to: string) => useDelayedAttendance(from, to),
  useHrAttendanceDayTotals: () => result([]),
  useHrAttendanceSummary: () => result(undefined),
  useTeamLeave: () => result([]),
}))

const scrollIntoView = vi.fn()

describe('HrClockPage jump after "Prüfen" (AUT-3013)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Element.prototype.scrollIntoView = scrollIntoView
    state.pastDay = addLocalDays(formatLocalDateInZone(new Date(), ZONE), -2)
    state.events = [{
      id: 'auto', employeeId: 'emp-1', type: 'CLOCK_OUT', source: 'AUTO_SHIFT_CLOSE', note: null,
      occurredAt: `${state.pastDay}T12:00:00.000Z`, createdAt: `${state.pastDay}T12:00:00.000Z`,
      voided: false, needsReview: true,
    } as { id: string }]
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    scrollIntoView.mockReset()
  })

  it('WHEN a past day loads slower than the table skeleton delay THEN its entry is still highlighted and scrolled to', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/hr/clock']}>
          <HrClockPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const row = () => document.querySelector('[data-row-id="auto"]')

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.review.open }))
    await act(() => vi.advanceTimersByTimeAsync(DELAY_MS))
    // The data is there, the skeleton still holds the rows back.
    expect(row()).toBeNull()

    await act(() => vi.advanceTimersByTimeAsync(1000))

    expect(row()).toHaveAttribute('data-review-target')
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(row())
    expect(screen.getByTestId('attendance-employee-heading')).toHaveFocus()
  })
})
