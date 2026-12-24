import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { toast } from 'sonner'
import { AttendanceEntryDialog } from './AttendanceEntryDialog'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  punch: vi.fn(),
  correct: vi.fn(),
  cancel: vi.fn(),
  shift: vi.fn(),
  addBreak: vi.fn(),
}))

vi.mock('@/api/hr', () => ({
  usePunchEmployeeClock: () => ({ mutate: mocks.punch, isPending: false }),
  useCorrectAttendanceEvent: () => ({ mutate: mocks.correct, isPending: false }),
  useCancelAttendanceEvent: () => ({ mutate: mocks.cancel, isPending: false }),
  useCreateAttendanceShift: () => ({ mutate: mocks.shift, isPending: false }),
  useCreateAttendanceBreak: () => ({ mutate: mocks.addBreak, isPending: false }),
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
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.cancel.mockReset()
    mocks.correct.mockReset()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('AUT-2397 blocks a correction to a future time today with an error at the time field and sends nothing', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z')) // 11:00 Vienna
    render(
      <AttendanceEntryDialog
        target={{ mode: 'correct', event: { ...event, occurredAt: '2026-12-04T05:00:00.000Z', source: 'SELF', needsReview: false } }}
        timezone='Europe/Vienna'
        onClose={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByLabelText(deHr.clock.entry.time), { target: { value: '12:30' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Tippfehler' } })

    expect(screen.getByText(deHr.clock.entry.timeInFuture)).toBeInTheDocument()
    expect(screen.getByLabelText(deHr.clock.entry.time)).toHaveAttribute('aria-invalid', 'true')
    const submit = screen.getByRole('button', { name: deHr.clock.entry.correct.submit })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest('form') as HTMLFormElement)
    expect(mocks.correct).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(deHr.clock.entry.time), { target: { value: '11:00' } })
    expect(screen.queryByText(deHr.clock.entry.timeInFuture)).not.toBeInTheDocument()
    expect(submit).toBeEnabled()
  })

  it('AUT-2397 blocks a correction dated after today with an error at the date field and sends nothing', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z')) // 04.12.2026 11:00 Vienna
    render(
      <AttendanceEntryDialog
        target={{ mode: 'correct', event: { ...event, occurredAt: '2026-12-04T05:00:00.000Z', source: 'SELF', needsReview: false } }}
        timezone='Europe/Vienna'
        onClose={vi.fn()}
      />,
    )

    const date = screen.getByLabelText(deHr.clock.entry.date)
    fireEvent.change(date, { target: { value: '05.12.2026' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Tippfehler' } })

    expect(date).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(deHr.clock.entry.dateInFuture)).toBeInTheDocument()
    expect(screen.queryByText(deHr.clock.entry.timeInFuture)).not.toBeInTheDocument()
    const submit = screen.getByRole('button', { name: deHr.clock.entry.correct.submit })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest('form') as HTMLFormElement)
    expect(mocks.correct).not.toHaveBeenCalled()

    fireEvent.change(date, { target: { value: '04.12.2026' } })
    expect(screen.queryByText(deHr.clock.entry.dateInFuture)).not.toBeInTheDocument()
    expect(submit).toBeEnabled()
  })

  it('AUT-2574 does not send a correction while the date text is not a real day', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'))
    render(
      <AttendanceEntryDialog
        target={{ mode: 'correct', event: { ...event, occurredAt: '2026-12-04T05:00:00.000Z', source: 'SELF', needsReview: false } }}
        timezone='Europe/Vienna'
        onClose={vi.fn()}
      />,
    )

    const date = screen.getByLabelText(deHr.clock.entry.date)
    fireEvent.change(date, { target: { value: '99.99.2026' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Tippfehler' } })
    fireEvent.submit(screen.getByRole('button', { name: deHr.clock.entry.correct.submit }).closest('form') as HTMLFormElement)

    expect(mocks.correct).not.toHaveBeenCalled()
    expect((date as HTMLInputElement).validity.valid).toBe(false)
  })

  it('AUT-2398 names the employee in the title and the success toast when adding an entry', () => {
    mocks.addBreak.mockImplementation((_payload: unknown, options: { onSuccess: (response: unknown) => void }) => options.onSuccess({ pausedTasks: [] }))
    render(
      <AttendanceEntryDialog
        target={{ mode: 'add', employeeId: 'emp-1', day: '2026-12-08' }}
        employeeNames={new Map([['emp-1', 'Sabine Kern']])}
        timezone='Europe/Vienna'
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText('Stempelung nachtragen – Sabine Kern')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.type), { target: { value: 'PAUSE' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.from), { target: { value: '12:00' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.to), { target: { value: '12:30' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: 'vergessen' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.add.submit }))

    expect(toast.success).toHaveBeenCalledWith('Sabine Kern: Pause 12:00–12:30 am 08.12. nachgetragen')
  })

  it('AUT-3006 adds a Pause with both times and one note in one request', () => {
    render(<AttendanceEntryDialog target={{ mode: 'add', employeeId: 'emp-1', day: '2026-12-08', type: 'PAUSE' }} timezone='Europe/Vienna' onClose={vi.fn()} />)

    expect(screen.getByLabelText(deHr.clock.entry.type)).toHaveValue('PAUSE')
    expect(screen.queryByLabelText(deHr.clock.entry.time)).toBeNull()
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.from), { target: { value: '12:00' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: ' Mittag ' } })
    const submit = screen.getByRole('button', { name: deHr.clock.entry.add.submit })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.to), { target: { value: '11:30' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deHr.clock.entry.blocked.order)
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.to), { target: { value: '12:30' } })
    fireEvent.click(submit)

    expect(mocks.addBreak).toHaveBeenCalledWith(
      { employeeId: 'emp-1', startAt: '2026-12-08T11:00:00.000Z', endAt: '2026-12-08T11:30:00.000Z', note: 'Mittag' },
      expect.any(Object),
    )
    expect(mocks.punch).not.toHaveBeenCalled()
  })

  it('AUT-3006 keeps the dialog open and shows the server error when the break does not fit', () => {
    mocks.addBreak.mockImplementation((_payload: unknown, options: { onError: (failure: unknown) => void }) => options.onError(new Error('passt nicht')))
    const onClose = vi.fn()
    render(<AttendanceEntryDialog target={{ mode: 'add', employeeId: 'emp-1', day: '2026-12-08', type: 'PAUSE' }} timezone='Europe/Vienna' onClose={onClose} />)

    fireEvent.change(screen.getByLabelText(deHr.clock.entry.from), { target: { value: '12:00' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.to), { target: { value: '12:30' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: 'Mittag' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.add.submit }))

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('AUT-2398 shows the original entry and the employee when correcting', () => {
    render(
      <AttendanceEntryDialog target={{ mode: 'correct', event }} employeeNames={new Map([['emp-1', 'Sabine Kern']])} timezone='Europe/Vienna' onClose={vi.fn()} />,
    )

    expect(screen.getByText('Stempelung korrigieren – Sabine Kern')).toBeInTheDocument()
    expect(screen.getByTestId('attendance-entry-original')).toHaveTextContent('Original: Gehen 23:59, 04.12., Automatischer Schichtabschluss')
  })

  it('AUT-2398 shows the original entry, the employee and a named toast when cancelling', () => {
    mocks.cancel.mockImplementation((_payload: unknown, options: { onSuccess: (response: unknown) => void }) => options.onSuccess({ pausedTasks: [] }))
    render(
      <AttendanceEntryDialog target={{ mode: 'cancel', event }} employeeNames={new Map([['emp-1', 'Sabine Kern']])} timezone='Europe/Vienna' onClose={vi.fn()} />,
    )

    expect(screen.getByText('Stempelung stornieren – Sabine Kern')).toBeInTheDocument()
    expect(screen.getByTestId('attendance-entry-original')).toHaveTextContent('Gehen 23:59, 04.12.')
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Irrtum' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.cancel.submit }))

    expect(toast.success).toHaveBeenCalledWith('Sabine Kern: Gehen 23:59 am 04.12. storniert')
  })

  it.each([
    [[{ id: 't1', title: 'Bremsen' }], 'Sabine Kern: Gehen 23:59 am 04.12. storniert · Aufgabe Bremsen pausiert'],
    [[{ id: 't1', title: 'Bremsen' }, { id: 't2', title: 'Ölwechsel' }], 'Sabine Kern: Gehen 23:59 am 04.12. storniert · 2 Aufgaben pausiert'],
  ])('AUT-3000 names the paused tasks in the cancel toast (%j)', (pausedTasks, expected) => {
    mocks.cancel.mockImplementation((_payload: unknown, options: { onSuccess: (response: unknown) => void }) => options.onSuccess({ pausedTasks }))
    render(
      <AttendanceEntryDialog target={{ mode: 'cancel', event }} employeeNames={new Map([['emp-1', 'Sabine Kern']])} timezone='Europe/Vienna' onClose={vi.fn()} />,
    )

    fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Irrtum' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.cancel.submit }))

    expect(toast.success).toHaveBeenCalledWith(expected)
  })

  it('AUT-2398 falls back to the plain title and toast when the name is unknown', () => {
    mocks.punch.mockImplementation((_payload: unknown, options: { onSuccess: (response: unknown) => void }) => options.onSuccess({ pausedTasks: [] }))
    render(<AttendanceEntryDialog target={{ mode: 'add', employeeId: 'emp-9', day: '2026-12-08' }} timezone='Europe/Vienna' onClose={vi.fn()} />)

    expect(screen.getByText(deHr.clock.entry.add.title)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.time), { target: { value: '12:00' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.add.submit }))
    expect(toast.success).toHaveBeenCalledWith(deHr.clock.entry.add.success)
  })

  it('adds a missing CLOCK_OUT of yesterday with tenant time and a required note', () => {
    render(
      <AttendanceEntryDialog
        target={{ mode: 'add', employeeId: 'emp-1', day: '2026-12-04' }}
        timezone='Europe/Vienna'
        onClose={vi.fn()}
      />,
    )

    const submit = screen.getByRole('button', { name: deHr.clock.entry.add.submit })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.type), { target: { value: 'CLOCK_OUT' } })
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

  describe('AUT-2399 pair cancel and named conflicts', () => {
    const pause = { ...event, id: 'pause', type: 'PAUSE' as const, source: 'MANAGER' as const, occurredAt: '2026-12-08T11:00:00.000Z', needsReview: false }
    const back = { ...pause, id: 'back', type: 'CLOCK_IN' as const, occurredAt: '2026-12-08T11:30:00.000Z' }

    it('cancels Pause and the following Kommen in one step with one reason', () => {
      render(<AttendanceEntryDialog target={{ mode: 'cancel', event: pause, partner: back }} timezone='Europe/Vienna' onClose={vi.fn()} />)

      expect(screen.getByLabelText(/Pause 12:00 \+ Kommen 12:30 zusammen stornieren/)).toBeChecked()
      fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Falscher Tag' } })
      fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.cancel.submit }))

      expect(mocks.cancel).toHaveBeenCalledWith(
        { eventId: 'pause', payload: { reason: 'Falscher Tag', withPartner: true, partnerEventId: 'back' } },
        expect.any(Object),
      )
    })

    it('cancels only the single entry when the pair option is switched off', () => {
      render(<AttendanceEntryDialog target={{ mode: 'cancel', event: pause, partner: back }} timezone='Europe/Vienna' onClose={vi.fn()} />)

      fireEvent.click(screen.getByRole('checkbox'))
      fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Nur Pause' } })
      fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.cancel.submit }))

      expect(mocks.cancel).toHaveBeenCalledWith(
        { eventId: 'pause', payload: { reason: 'Nur Pause' } },
        expect.any(Object),
      )
    })

    it('names the blocking entry when a cancel fails on the sequence', () => {
      mocks.cancel.mockImplementation((_payload, options) =>
        options.onError({
          status: 409,
          data: {
            statusCode: 409,
            code: 'ATTENDANCE_CANCEL_BREAKS_SEQUENCE',
            message: 'x',
            conflictingEventId: 'back',
            conflictingType: 'CLOCK_IN',
            conflictingAt: '08.12. 12:30',
          },
        }),
      )
      render(<AttendanceEntryDialog target={{ mode: 'cancel', event: pause }} timezone='Europe/Vienna' onClose={vi.fn()} />)
      fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'Falscher Tag' } })
      fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.cancel.submit }))

      expect(screen.getByRole('alert')).toHaveTextContent('Kommen 08.12. 12:30')
    })

    it('offers the replacement row when the entry was already corrected and shows its values after opening it', () => {
      mocks.correct.mockImplementation((_payload, options) =>
        options.onError({
          status: 409,
          data: { statusCode: 409, code: 'ATTENDANCE_EVENT_ALREADY_CORRECTED', message: 'x', replacementEventId: 'back' },
        }),
      )
      const props = { dayEvents: [pause, back], timezone: 'Europe/Vienna', onClose: vi.fn() }
      const { rerender } = render(<AttendanceEntryDialog target={{ mode: 'correct', event: pause }} onRetarget={vi.fn()} {...props} />)
      fireEvent.change(screen.getByLabelText(deHr.clock.entry.reason), { target: { value: 'nochmal' } })
      fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.correct.submit }))
      expect(screen.getByRole('alert')).toHaveTextContent('bereits korrigiert')

      rerender(<AttendanceEntryDialog target={{ mode: 'correct', event: back }} onRetarget={vi.fn()} {...props} />)

      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByLabelText(deHr.clock.entry.time)).toHaveValue('12:30')
      expect(screen.getByLabelText(deHr.clock.entry.type)).toHaveValue('CLOCK_IN')
      expect(screen.getByLabelText(deHr.clock.entry.reason)).toHaveValue('')
    })
  })

  describe('AUT-2399 add a whole shift', () => {
    it('says why the button is disabled and sends Kommen and Gehen in one call', () => {
      render(<AttendanceEntryDialog target={{ mode: 'shift', employeeId: 'emp-1', day: '2026-12-09' }} timezone='Europe/Vienna' onClose={vi.fn()} />)

      const submit = screen.getByRole('button', { name: deHr.clock.entry.shift.submit })
      expect(submit).toBeDisabled()
      expect(screen.getByTestId('attendance-shift-blocker')).toHaveTextContent(deHr.clock.entry.shift.blocker.fillAll)

      fireEvent.change(screen.getByLabelText(deHr.clock.entry.shift.from), { target: { value: '08:00' } })
      fireEvent.change(screen.getByLabelText(deHr.clock.entry.shift.to), { target: { value: '08:00' } })
      fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: 'Vergessen' } })
      expect(screen.getByTestId('attendance-shift-blocker')).toHaveTextContent(deHr.clock.entry.shift.blocker.order)

      fireEvent.change(screen.getByLabelText(deHr.clock.entry.shift.to), { target: { value: '16:00' } })
      expect(screen.queryByTestId('attendance-shift-blocker')).toBeNull()
      fireEvent.click(submit)

      expect(mocks.shift).toHaveBeenCalledWith(
        { employeeId: 'emp-1', clockInAt: '2026-12-09T07:00:00.000Z', clockOutAt: '2026-12-09T15:00:00.000Z', note: 'Vergessen' },
        expect.any(Object),
      )
    })
  })

  it('AUT-3006 saves a shift together with its break and blocks a half or outside break', () => {
    render(<AttendanceEntryDialog target={{ mode: 'shift', employeeId: 'emp-1', day: '2026-12-09' }} timezone='Europe/Vienna' onClose={vi.fn()} />)
    const shift = deHr.clock.entry.shift
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
    type(shift.from, '07:20')
    type(shift.to, '16:20')
    type(deHr.clock.entry.note, 'Vergessen')
    const submit = screen.getByRole('button', { name: shift.submit })
    type(shift.breakFrom, '12:00')
    expect(screen.getByTestId('attendance-shift-blocker')).toHaveTextContent(shift.blocker.breakPair)
    expect(submit).toBeDisabled()
    type(shift.breakTo, '17:00')
    expect(screen.getByTestId('attendance-shift-blocker')).toHaveTextContent(shift.blocker.breakRange)
    type(shift.breakTo, '12:30')
    fireEvent.click(submit)

    expect(mocks.shift).toHaveBeenCalledWith(
      expect.objectContaining({ breaks: [{ startAt: '2026-12-09T11:00:00.000Z', endAt: '2026-12-09T11:30:00.000Z' }] }),
      expect.any(Object),
    )
  })

  it('AUT-3005: a night shift shows next day and duration before saving and sends "Gehen" on the next day', () => {
    render(<AttendanceEntryDialog target={{ mode: 'shift', employeeId: 'emp-1', day: '2025-12-14' }} timezone='Europe/Vienna' onClose={vi.fn()} />)

    fireEvent.change(screen.getByLabelText(deHr.clock.entry.shift.from), { target: { value: '22:00' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.shift.to), { target: { value: '06:00' } })
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: 'Pannendienst' } })
    expect(screen.getByTestId('attendance-shift-next-day')).toHaveTextContent('+1 Tag (15.12.)')
    expect(screen.getByTestId('attendance-shift-duration')).toHaveTextContent('Dauer 8:00 h')
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.entry.shift.submit }))

    expect(mocks.shift).toHaveBeenCalledWith(
      { employeeId: 'emp-1', clockInAt: '2025-12-14T21:00:00.000Z', clockOutAt: '2025-12-15T05:00:00.000Z', note: 'Pannendienst' },
      expect.any(Object),
    )
  })

  it('AUT-2593: "Nachtragen" without a note is disabled, says "Notiz fehlt" under the button and marks the label', () => {
    render(<AttendanceEntryDialog target={{ mode: 'add', employeeId: 'emp-1', day: '2026-12-04' }} timezone='Europe/Vienna' onClose={vi.fn()} />)

    const submit = screen.getByRole('button', { name: deHr.clock.entry.add.submit })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.time), { target: { value: '08:00' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deHr.clock.entry.add.reasonMissing)
    expect(submit).toHaveAttribute('aria-describedby', screen.getByTestId('disabled-reason').id)
    expect(screen.getByText(deHr.clock.entry.note)).toHaveClass('after:content-[\'*\']')
    expect(screen.getByLabelText(deHr.clock.entry.note)).toHaveAttribute('aria-required', 'true')

    fireEvent.change(screen.getByLabelText(deHr.clock.entry.note), { target: { value: 'x' } })
    expect(submit).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
  })

  it('AUT-2593: "Korrigieren" without a reason says "Grund fehlt" under the button', () => {
    render(<AttendanceEntryDialog target={{ mode: 'correct', event }} timezone='Europe/Vienna' onClose={vi.fn()} />)

    expect(screen.getByRole('button', { name: deHr.clock.entry.correct.submit })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deHr.clock.entry.correct.reasonMissing)
  })

  it('AUT-2593: "Art" starts on "Kommen" when clocked out and on "Gehen" when clocked in', () => {
    const open = (dayEvents: unknown[]) => render(
      <AttendanceEntryDialog target={{ mode: 'add', employeeId: 'emp-1', day: '2026-12-04' }} timezone='Europe/Vienna' dayEvents={dayEvents as never} onClose={vi.fn()} />,
    )
    open([])
    expect(screen.getByLabelText(deHr.clock.entry.type)).toHaveValue('CLOCK_IN')
    cleanup()
    open([{ ...event, id: 'in', type: 'CLOCK_IN', source: 'SELF' }])
    expect(screen.getByLabelText(deHr.clock.entry.type)).toHaveValue('CLOCK_OUT')
  })
  it('AUT-3001 tells that the automatically ended task time ends at the corrected time too', () => {
    render(<AttendanceEntryDialog target={{ mode: 'correct', event }} timezone='Europe/Vienna' onClose={vi.fn()} />)
    expect(screen.getByTestId('attendance-entry-auto-close-labor')).toHaveTextContent('endet dann auch um 23:59')
    fireEvent.change(screen.getByLabelText(deHr.clock.entry.time), { target: { value: '16:00' } })
    expect(screen.getByTestId('attendance-entry-auto-close-labor')).toHaveTextContent('endet dann auch um 16:00')
  })

  it('AUT-3001 shows no task-time note for a leave the person punched themselves', () => {
    render(<AttendanceEntryDialog target={{ mode: 'correct', event: { ...event, source: 'SELF', needsReview: false } }} timezone='Europe/Vienna' onClose={vi.fn()} />)
    expect(screen.queryByTestId('attendance-entry-auto-close-labor')).toBeNull()
  })
})
