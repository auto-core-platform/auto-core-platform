import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import enHr from '../../../../../locales/en/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AttendanceDaySummary } from './AttendanceDaySummary'
import { configuredBreakHint } from './configured-break-hint'
import { DayHints, MonthHints } from './AttendanceHints'

registerGermanUiForTests()

const useAttendanceHints = vi.hoisted(() => vi.fn())
vi.mock('@/api/hr-attendance-rules', () => ({ useAttendanceHints }))

const hint = (kind: string, actualMinutes: number, limitMinutes: number, weeks: number | null = null) => ({
  kind: kind as 'REST',
  day: '2026-12-07',
  actualMinutes,
  limitMinutes,
  weeks,
})

const row = {
  employeeId: 'e1',
  hints: [hint('DAILY_WORK', 780, 720), hint('REST', 60, 660), hint('BREAK', 20, 30), hint('AVERAGE_WORK', 3000, 2880, 17)],
  weeks: [{ weekStart: '2026-12-07', workMinutes: 3120, averageMinutes: 3000, averageWeeks: 17 }],
}

beforeEach(() => useAttendanceHints.mockReturnValue({ data: [row], error: null }))
afterEach(cleanup)

describe('DayHints (AUT-3010)', () => {
  it('shows week total, average and every hint with actual and limit', () => {
    render(<DayHints data={[row]} error={null} />)

    expect(screen.getByTestId('attendance-week').textContent).toBe('Woche ab 07.12.2026: 52:00 h · Schnitt 17 Wochen: 50:00 h')
    expect(screen.getByTestId('attendance-hint-DAILY_WORK').textContent).toBe('Hinweis: Arbeit am Tag 13:00 h, Grenzwert 12:00 h')
    expect(screen.getByTestId('attendance-hint-REST').textContent).toBe('Hinweis: Ruhezeit 1:00 h, Grenzwert 11:00 h')
    expect(screen.getByTestId('attendance-hint-BREAK').textContent).toBe('Hinweis: Pause 0:20 h, Grenzwert 0:30 h')
    expect(screen.getByTestId('attendance-hint-AVERAGE_WORK').textContent).toBe('Hinweis: Schnitt (17 Wochen) 50:00 h, Grenzwert 48:00 h')
  })

  it('shows nothing without data and a line when loading failed', () => {
    const { container, rerender } = render(<DayHints data={[]} error={null} />)
    expect(container.textContent).toBe('')

    rerender(<DayHints data={undefined} error={new Error('boom') as never} />)
    expect(screen.getByTestId('attendance-hints-unavailable').textContent).toBe(deHr.clock.hints.unavailable)
  })
})

describe('MonthHints (AUT-3010)', () => {
  const month = () => render(<MonthHints from='2026-12-01' to='2026-12-31' names={new Map([['e1', 'Anna Leiter']])} />)

  it('groups the hints of the month by person with the day', () => {
    month()

    expect(screen.getByRole('heading', { name: 'Anna Leiter' })).toBeTruthy()
    expect(screen.getByTestId('attendance-hint-REST').textContent).toBe('07.12.2026 · Hinweis: Ruhezeit 1:00 h, Grenzwert 11:00 h')
  })

  it('AUT-3027: leaves out the people the site filter hides', () => {
    render(<MonthHints from='2026-12-01' to='2026-12-31' names={new Map([['e1', 'Anna Leiter']])} include={() => false} />)

    expect(screen.queryByRole('heading', { name: 'Anna Leiter' })).toBeNull()
  })

  it('says so when the month has no hints', () => {
    useAttendanceHints.mockReturnValue({ data: [{ ...row, hints: [] }], error: null })
    month()

    expect(screen.getByTestId('month-hints').textContent).toBe(`${deHr.clock.hints.title}${deHr.clock.hints.none}`)
  })

  it('shows the error line and has English texts for every key', () => {
    useAttendanceHints.mockReturnValue({ data: undefined, error: new Error('boom') })
    month()

    expect(screen.getByTestId('attendance-hints-unavailable')).toBeTruthy()
    expect(Object.keys(enHr.clock.hints.kind)).toEqual(Object.keys(deHr.clock.hints.kind))
    expect(Object.keys(enHr.clock.rules.field)).toEqual(Object.keys(deHr.clock.rules.field))
  })
})

describe('AttendanceDaySummary break line (AUT-3010)', () => {
  const summary = { workMinutes: 420, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: true, leaveConflict: false }
  const view = (configuredBreakHint: boolean | undefined, breakMissing = true) => (
    <AttendanceDaySummary summary={{ ...summary, breakMissing } as never} timezone='Europe/Vienna' t={((key: string) => key) as never} configuredBreakHint={configuredBreakHint} breakAction={<span>add-break</span>} />
  )

  it('keeps its own line and the add-break action until the limits cover the day', () => {
    render(view(undefined))
    expect(screen.getByTestId('summary-break-missing').textContent).toBe('clock.summary.breakMissing')
    expect(screen.getByText('add-break')).toBeTruthy()
  })

  it('leaves the text to the hints and keeps the action when the limits raise a break hint', () => {
    render(view(true, false))
    expect(screen.queryByTestId('summary-break-missing')).toBeNull()
    expect(screen.getByText('add-break')).toBeTruthy()
  })

  it('shows neither when the limits raise no break hint', () => {
    render(view(false))
    expect(screen.queryByTestId('summary-break-missing')).toBeNull()
    expect(screen.queryByText('add-break')).toBeNull()
  })

  it('reads the break hint of the day and falls back while the hints are unknown or failed', () => {
    const data = [{ employeeId: 'e1', weeks: [], hints: [{ kind: 'BREAK' as const, day: '2026-12-07', actualMinutes: 30, limitMinutes: 45, weeks: null }] }]
    expect(configuredBreakHint({ data, error: null }, '2026-12-07')).toBe(true)
    expect(configuredBreakHint({ data, error: null }, '2026-12-08')).toBe(false)
    expect(configuredBreakHint({ data: [], error: null }, '2026-12-07')).toBeUndefined()
    expect(configuredBreakHint({ data, error: new Error('x') }, '2026-12-07')).toBeUndefined()
  })
})
