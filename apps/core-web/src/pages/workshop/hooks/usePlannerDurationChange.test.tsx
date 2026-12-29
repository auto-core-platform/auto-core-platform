// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { usePlannerDurationChange } from './usePlannerDurationChange'

vi.mock('@/api/workshop', async (importOriginal) => ({
  ...(await importOriginal<typeof workshopApi>()),
  fetchWorkshopPlanner: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const openings = [5, 6].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' }))
const booking = plannerBooking('0010', '06:00', '08:00', { mechanicId: 'm1' })
const loaded = { from: '2026-08-20T22:00:00.000Z', to: '2026-08-21T22:00:00.000Z' }

function renderChange() {
  const applyOutcome = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { result } = renderHook(
    () =>
      usePlannerDurationChange({
        bookings: [booking],
        employeesAway: [],
        openings,
        holidays: [],
        loaded,
        plannerTimezone: 'Europe/Vienna',
        t: ((key: string) => key) as never,
        applyOutcome,
      }),
    { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> },
  )
  return { change: result.current, applyOutcome }
}

describe('usePlannerDurationChange (AUT-4140)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('checks within the loaded day at once', () => {
    const { change, applyOutcome } = renderChange()
    change(booking, '2026-08-21T08:30:00.000Z')
    expect(applyOutcome).toHaveBeenCalledWith(expect.objectContaining({ kind: 'move' }), expect.anything())
    expect(workshopApi.fetchWorkshopPlanner).not.toHaveBeenCalled()
  })

  it('loads the further days for a new end beyond the board and finds the order there', async () => {
    const nextDay = {
      ...plannerBooking('0011', '06:00', '07:00', { mechanicId: 'm1' }),
      scheduledStartAt: '2026-08-22T06:00:00.000Z',
      scheduledEndAt: '2026-08-22T07:00:00.000Z',
    }
    vi.mocked(workshopApi.fetchWorkshopPlanner).mockResolvedValue({
      bookings: [nextDay], employeesAway: [], openings, holidays: [],
    } as never)
    const { change, applyOutcome } = renderChange()
    change(booking, '2026-08-22T08:00:00.000Z')
    await waitFor(() => expect(applyOutcome).toHaveBeenCalled())
    expect(applyOutcome.mock.calls[0]![0]).toMatchObject({
      kind: 'conflict',
      conflict: { overlapOrderNumber: 'WO-2026-0011' },
    })
  })

  it('saves nothing and shows an error when those days cannot be loaded', async () => {
    vi.mocked(workshopApi.fetchWorkshopPlanner).mockRejectedValue(new Error('offline'))
    const { change, applyOutcome } = renderChange()
    change(booking, '2026-08-22T08:00:00.000Z')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(applyOutcome).not.toHaveBeenCalled()
  })
})
