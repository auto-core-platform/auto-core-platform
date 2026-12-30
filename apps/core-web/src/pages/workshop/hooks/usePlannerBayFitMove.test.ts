// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import { i18n } from '@/lib/i18n'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { usePlannerBayFitMove } from './usePlannerBayFitMove'
import { usePlannerPendingReschedule } from './usePlannerPendingReschedule'

vi.mock('sonner', () => ({ toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))
const mutateAsync = vi.fn(() => Promise.resolve({}))
vi.mock('@/api/workshop', () => ({ useUpdateWorkshopOrder: () => ({ mutateAsync }) }))

const bays = [
  { id: 'lift', name: 'Bühne 1', kind: 'LIFT' },
  { id: 'align', name: 'Achse', kind: 'ALIGNMENT' },
]
const booking = plannerBooking('0001', '08:00', '09:00', {
  bayId: 'align',
  bayRequirement: { kind: 'ALIGNMENT', typeName: 'Achsvermessung' },
})
const START = new Date(booking.scheduledStartAt).toISOString()
const HOUR = 3_600_000
const shownDay = { from: new Date(Date.parse(START) - HOUR).toISOString(), to: new Date(Date.parse(START) + 4 * HOUR).toISOString() }
const nextDay = { from: shownDay.to, to: new Date(Date.parse(shownDay.to) + 24 * HOUR).toISOString() }

type Options = { action?: { label: string; onClick: () => void } }
const lastOptions = () => vi.mocked(toast.warning).mock.calls.at(-1)![1] as Options

function setup({ moved = true, bookings = [booking] } = {}) {
  const perform = vi.fn(() => Promise.resolve(moved))
  const t = i18n.getFixedT('de', 'workshop') as TFunction<'workshop'>
  const context = { bookings, bays, onlineRequests: [], loadedRange: shownDay as typeof shownDay | null }
  const { result, rerender, unmount } = renderHook((props) => usePlannerBayFitMove(props, t, perform), {
    initialProps: context,
  })
  const drop = (bayId: string) => act(async () => void (await result.current('0001', bayId, START, HOUR)))
  const reload = (bayId: string) => rerender({ ...context, bookings: [{ ...booking, bayId }] })
  const show = (loadedRange: typeof shownDay | null) => rerender({ ...context, bookings: [], loadedRange })
  return { perform, drop, reload, show, unmount }
}

describe('usePlannerBayFitMove (AUT-4141)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('WHEN a booking is dragged onto an unsuitable bay THEN it moves, warns and switches back in one click', async () => {
    const { perform, drop } = setup()

    await drop('lift')

    expect(perform).toHaveBeenCalledWith('0001', 'lift', START, HOUR, undefined)
    expect(toast.warning).toHaveBeenCalledWith('Achsvermessung braucht den Achsmessstand', expect.anything())
    expect(lastOptions().action?.label).toBe('Zum passenden Platz wechseln')

    await act(async () => lastOptions().action!.onClick())

    expect(perform).toHaveBeenLastCalledWith('0001', 'align', START, HOUR, {
      bayId: 'lift',
      startIso: START,
      endIso: new Date(booking.scheduledEndAt).toISOString(),
    })
    expect(toast.dismiss).toHaveBeenCalledWith('planner-bay-fit-0001')
  })

  it('WHEN no fitting bay is free THEN it warns without offering a switch', async () => {
    const other = plannerBooking('0002', '08:00', '09:00', { bayId: 'align' })
    const { drop } = setup({ bookings: [booking, other] })

    await drop('lift')

    expect(toast.warning).toHaveBeenCalledTimes(1)
    expect(lastOptions().action).toBeUndefined()
  })

  it('WHEN the order needs no bay kind or the server refuses the move THEN nothing is warned', async () => {
    await setup({ bookings: [plannerBooking('0001', '08:00', '09:00')] }).drop('lift')
    await setup({ moved: false }).drop('lift')

    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('WHEN the drop is undone THEN the warning is removed', async () => {
    const t = i18n.getFixedT('de', 'workshop') as TFunction<'workshop'>
    const context = { bookings: [booking], bays, onlineRequests: [], loadedRange: shownDay, plannerTimezone: 'Europe/Vienna' }
    const { result } = renderHook(() => {
      const { performReschedule } = usePlannerPendingReschedule(t, context)
      return usePlannerBayFitMove(context, t, (id, bay, start, duration, seen) => performReschedule(id, bay, start, duration, undefined, seen))
    })
    await act(async () => void (await result.current('0001', 'lift', START, HOUR)))
    expect(toast.dismiss).not.toHaveBeenCalled()
    const moved = vi.mocked(toast.success).mock.calls[0]![1] as Options

    await act(async () => moved.action!.onClick())

    expect(toast.dismiss).toHaveBeenCalledWith('planner-bay-fit-0001')
  })

  it('WHEN the order is moved on by another way THEN the reloaded planner removes the warning', async () => {
    const { drop, reload } = setup()
    await drop('lift')

    // The reload first shows the dropped slot, then the one "Termin verschieben" saved.
    reload('lift')
    expect(toast.dismiss).not.toHaveBeenCalled()
    reload('align')

    expect(toast.dismiss).toHaveBeenCalledWith('planner-bay-fit-0001')
  })

  it('WHEN the order is gone from the reloaded day it was warned on THEN the warning is removed', async () => {
    const { drop, show } = setup()
    await drop('lift')

    // "Termin verschieben" to tomorrow, or a cancellation: today no longer has the order.
    show(shownDay)

    expect(toast.dismiss).toHaveBeenCalledWith('planner-bay-fit-0001')
  })

  it('WHEN another day is shown or loading THEN the warning stays', async () => {
    const { drop, show } = setup()
    await drop('lift')

    show(null)
    show(nextDay)

    expect(toast.dismiss).not.toHaveBeenCalled()
  })

  it('WHEN the planner is left THEN no warning stays behind', async () => {
    const { drop, unmount } = setup()
    await drop('lift')

    unmount()

    expect(toast.dismiss).toHaveBeenCalledWith('planner-bay-fit-0001')
  })
})
