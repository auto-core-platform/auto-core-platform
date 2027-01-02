import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkshopFreeSlots } from '@/api/workshop-free-slots'
import { usePlannerFreeTimeSuggestion } from './usePlannerFreeTimeSuggestion'

vi.mock('@/api/workshop-free-slots', () => ({ useWorkshopFreeSlots: vi.fn() }))

const slot = { bayId: 'bay-1', bayName: 'Bay 1', startAt: '2026-10-15T08:00:00.000Z', endAt: '2026-10-15T08:30:00.000Z' }
const prefill = { bayId: 'bay-1', suggestDate: '2026-10-15' }

function answer(slots: (typeof slot)[] | undefined, isFetching = false) {
  const data = slots && { timezone: 'Europe/Vienna', durationMinutes: 30, slots }
  vi.mocked(useWorkshopFreeSlots).mockReturnValue({ data, isFetching } as ReturnType<typeof useWorkshopFreeSlots>)
}

function run(patch: Partial<Parameters<typeof usePlannerFreeTimeSuggestion>[0]> = {}) {
  const setStartAt = vi.fn()
  const setEndAt = vi.fn()
  const initialProps = { open: true, prefill, bayId: 'bay-1', baysLoading: false, startAt: '', endAt: '', setStartAt, setEndAt, ...patch }
  const hook = renderHook((props) => usePlannerFreeTimeSuggestion(props), { initialProps })
  return { setStartAt, setEndAt, initialProps, ...hook }
}

describe('usePlannerFreeTimeSuggestion', () => {
  beforeEach(() => vi.mocked(useWorkshopFreeSlots).mockReset())

  it('fills the first free time of the day and bay, once', () => {
    answer([slot])
    const { setStartAt, setEndAt, rerender, initialProps } = run()
    expect(useWorkshopFreeSlots).toHaveBeenCalledWith({ durationMinutes: 30, fromDate: '2026-10-15', bayId: 'bay-1' })
    expect(setStartAt).toHaveBeenCalledWith(slot.startAt)
    expect(setEndAt).toHaveBeenCalledWith(slot.endAt)
    // The advisor clears the field again: it stays empty.
    rerender({ ...initialProps, startAt: '' })
    expect(setStartAt).toHaveBeenCalledOnce()
  })

  it('asks for the times of the order the link schedules (AUT-4239)', () => {
    answer([slot])
    run({ prefill: { ...prefill, orderId: 'wo-1' } as typeof prefill })
    expect(useWorkshopFreeSlots).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'wo-1' }))
  })

  it('waits for the bay of the prefill and for fresh data', () => {
    answer([slot], true)
    const { setStartAt, rerender, initialProps } = run({ bayId: '' })
    answer([slot])
    rerender({ ...initialProps, bayId: '' })
    expect(setStartAt).not.toHaveBeenCalled()
    rerender({ ...initialProps, bayId: 'bay-1' })
    expect(setStartAt).toHaveBeenCalledWith(slot.startAt)
  })

  it.each([
    ['there is no free slot', [], {}],
    ['the day is full and the next slot is later', [{ ...slot, startAt: '2026-10-16T06:00:00.000Z' }], {}],
    ['the request failed', undefined, {}],
    ['a start was typed', [slot], { startAt: '2026-10-15T12:00:00.000Z' }],
    ['another bay was picked', [slot], { bayId: 'bay-2' }],
  ])('leaves the fields alone when %s', (_name, slots, patch) => {
    answer(slots)
    const { setStartAt, setEndAt } = run(patch)
    expect(setStartAt).not.toHaveBeenCalled()
    expect(setEndAt).not.toHaveBeenCalled()
  })

  it('asks for nothing while closed, while the bays load or without a day', () => {
    answer(undefined)
    run({ open: false })
    run({ baysLoading: true })
    run({ prefill: { bayId: 'bay-1' } as typeof prefill })
    expect(vi.mocked(useWorkshopFreeSlots).mock.calls.every(([search]) => search === null)).toBe(true)
  })
})
