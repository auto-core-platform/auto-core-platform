// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { plannerSubmitReason } from './usePlannerSlotChecks'
import { plannerSlotRanges, usePlannerSlotDayData } from './usePlannerSlotDayData'

vi.mock('@/api/client', async (importOriginal) => ({ ...(await importOriginal<object>()), fetchWithAuth: vi.fn() }))

const TZ = 'Europe/Vienna'
const START = '2026-12-11T09:00:00.000Z'
const END = '2026-12-11T11:00:00.000Z'
const day = { bookings: [{ orderId: 'o-1' }], employeesAway: [{ employeeId: 'm-1' }] }

const respond = (ok: boolean) => ({ ok, json: () => Promise.resolve(day) }) as Response

function renderDayData(startAt: string, endAt: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(({ start, end }) => usePlannerSlotDayData(start, end, TZ), {
    wrapper,
    initialProps: { start: startAt, end: endAt },
  })
}

describe('plannerSlotRanges', () => {
  it('asks for nothing without a start', () => {
    expect(plannerSlotRanges('', '', TZ)).toEqual([])
  })

  it('covers the local start day while the end is open or reversed', () => {
    const wholeDay = [{ from: '2026-12-10T23:00:00.000Z', to: '2026-12-11T23:00:00.000Z' }]
    expect(plannerSlotRanges(START, '', TZ)).toEqual(wholeDay)
    expect(plannerSlotRanges(START, '2026-12-09T09:00:00.000Z', TZ)).toEqual(wholeDay)
  })

  it('splits a long window into queries the endpoint accepts, over the autumn clock change', () => {
    const ranges = plannerSlotRanges('2026-10-24T08:00:00.000Z', '2026-11-03T08:00:00.000Z', TZ)!
    expect(ranges).toHaveLength(2)
    expect(ranges[0].to).toBe(ranges[1].from)
    for (const { from, to } of ranges) expect(Date.parse(to) - Date.parse(from)).toBeLessThanOrEqual(8 * 86_400_000)
  })

  it('gives up on a window longer than it can check', () => {
    expect(plannerSlotRanges(START, '2027-06-11T09:00:00.000Z', TZ)).toBeNull()
  })
})

describe('usePlannerSlotDayData', () => {
  afterEach(() => vi.mocked(fetchWithAuth).mockReset())

  it('WHEN the date changes THEN that day is loaded and nothing of the old day is left while it loads', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(respond(true))
    const { result, rerender } = renderDayData(START, END)
    expect(result.current.status).toBe('loading')
    await waitFor(() => expect(result.current.status).toBe('ready'))
    expect(result.current.bookings).toHaveLength(1)
    expect(result.current.employeesAway).toHaveLength(1)

    vi.mocked(fetchWithAuth).mockReturnValueOnce(new Promise(() => {}))
    rerender({ start: '2026-12-14T09:00:00.000Z', end: '2026-12-14T11:00:00.000Z' })

    expect(result.current.status).toBe('loading')
    expect(result.current.bookings).toEqual([])
    expect(vi.mocked(fetchWithAuth).mock.calls[1][0]).toContain('from=2026-12-13T23')
  })

  it('WHEN loading fails THEN the status is error and retry loads again', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(respond(false)).mockResolvedValue(respond(true))
    const { result } = renderDayData(START, END)
    await waitFor(() => expect(result.current.status).toBe('error'))

    act(() => result.current.retry())

    await waitFor(() => expect(result.current.status).toBe('ready'))
  })

  it('WHEN the window is too long THEN it says so instead of ready', () => {
    const { result } = renderDayData(START, '2027-06-11T09:00:00.000Z')
    expect(result.current.status).toBe('tooLong')
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})

describe('plannerSubmitReason while the chosen day loads', () => {
  it('blocks the save', () => {
    const input = { orderId: 'o-1', vehicleSelected: false, bayId: 'b-1', startAt: START, endAt: END, bayCollision: null }
    expect(plannerSubmitReason({ ...input, checking: true })).toBe('checking')
    expect(plannerSubmitReason(input)).toBeNull()
  })
})
