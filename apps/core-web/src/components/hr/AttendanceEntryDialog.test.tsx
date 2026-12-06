import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AttendanceEntryDialog } from './AttendanceEntryDialog'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  punch: vi.fn(),
  correct: vi.fn(),
  cancel: vi.fn(),
}))

vi.mock('@/api/hr', () => ({
  usePunchEmployeeClock: () => ({ mutate: mocks.punch, isPending: false }),
  useCorrectAttendanceEvent: () => ({ mutate: mocks.correct, isPending: false }),
  useCancelAttendanceEvent: () => ({ mutate: mocks.cancel, isPending: false }),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const event = {
  id: 'evt-auto',
  employeeId: 'emp-1',
  type: 'CLOCK_OUT' as const,
  source: 'AUTO_SHIFT_CLOSE' as const,
  occurredAt: '2026-12-04T22:59:00.000Z',
  note: null,
  createdAt: '2026-12-04T22:59:00.000Z',
  correctsEventId: null,
  voided: false,
  voidReason: null,
  voidedAt: null,
  needsReview: true,
}

describe('AttendanceEntryDialog', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => cleanup())

  it('adds a missing CLOCK_OUT of yesterday with tenant time and a required note', () => {
    render(
      <AttendanceEntryDialog
        target={{ mode: 'add', employeeId: 'emp-1', day: '2026-12-04' }}
        timezone='Europe/Vienna'
        onClose={vi.fn()}
      />,
    )

    const submit = screen.getByRole('button', { name: deHr.clock.entry.add.submit })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.time), { target: { value: '16:30' } })
    expect(submit).toBeDisabled()

    fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: 'Freitag vergessen' } })
    fireEvent.click(submit)

    expect(mocks.punch).toHaveBeenCalledWith(
      { employeeId: 'emp-1', type: 'CLOCK_OUT', occurredAt: '2026-12-04T15:30:00.000Z', note: 'Freitag vergessen' },
      expect.any(Object),
    )
  })

  it('corrects an auto-closed shift end, prefilled with the stored tenant-local time', () => {
    render(<AttendanceEntryDialog target={{ mode: 'correct', event }} timezone='Europe/Vienna' onClose={vi.fn()} />)

    expect(screen.getByLabelText(deHr.clock.entry.time)).toHaveValue('23:59')
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.time), { target: { value: '16:30' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Gegangen um 16:30' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.correct.submit }))

    expect(mocks.correct).toHaveBeenCalledWith(
      {
        eventId: 'evt-auto',
        payload: { type: 'CLOCK_OUT', occurredAt: '2026-12-04T15:30:00.000Z', reason: 'Gegangen um 16:30' },
      },
      expect.any(Object),
    )
  })

  it('cancels with a reason only', () => {
    render(<AttendanceEntryDialog target={{ mode: 'cancel', event }} timezone='Europe/Vienna' onClose={vi.fn()} />)

    expect(screen.queryByLabelText(deHr.clock.entry.time)).toBeNull()
    const submit = screen.getByRole('button', { name: deHr.clock.entry.cancel.submit })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Falsch gestempelt' } })
    fireEvent.click(submit)

    expect(mocks.cancel).toHaveBeenCalledWith(
      { eventId: 'evt-auto', payload: { reason: 'Falsch gestempelt' } },
      expect.any(Object),
    )
  })

  it('shows the translated API error inside the dialog when the sequence is invalid', () => {
    mocks.punch.mockImplementation((_payload, options) =>
      options.onError({ status: 409, data: { statusCode: 409, code: 'ATTENDANCE_SEQUENCE_INVALID', message: 'x' } }),
    )
    render(
      <AttendanceEntryDialog
        target={{ mode: 'add', employeeId: 'emp-1', day: '2026-12-04' }}
        timezone='Europe/Vienna'
        onClose={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.time), { target: { value: '16:30' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.add.submit }))

    expect(screen.getByRole('alert')).toHaveTextContent('Stempelfolge')
  })
})
