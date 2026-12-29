// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import { i18n } from '@/lib/i18n'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { usePlannerBayFitMove } from './usePlannerBayFitMove'

vi.mock('sonner', () => ({ toast: { warning: vi.fn(), dismiss: vi.fn() } }))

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

type Options = { action?: { label: string; onClick: () => void } }
const lastOptions = () => vi.mocked(toast.warning).mock.calls.at(-1)![1] as Options

function setup({ moved = true, bookings = [booking] } = {}) {
  const perform = vi.fn(() => Promise.resolve(moved))
  const t = i18n.getFixedT('de', 'workshop') as TFunction<'workshop'>
  const context = { bookings, bays, onlineRequests: [] }
  const { result } = renderHook(() => usePlannerBayFitMove(context, t, perform))
  const drop = (bayId: string) => act(async () => void (await result.current('0001', bayId, START, HOUR)))
  return { perform, drop }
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
})
