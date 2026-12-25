import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AttendanceEvent, LeaveRequest } from '@/api/hr'
import { changeUiLanguage } from '@/lib/i18n'

import { TeamAttendanceOverview } from './TeamAttendanceOverview'

const teamLeave = vi.hoisted(() => ({ data: [] as unknown[] }))

vi.mock('@/api/hr', () => ({
  useTeamLeave: () => ({ data: teamLeave.data }),
  useHrAttendanceDayTotals: () => ({ data: [], isLoading: false, error: null }),
}))

const DAY = '2026-12-01'

function booking(id: string, leaveType: LeaveRequest['leaveType'], dayPart: LeaveRequest['dayPart'] = 'FULL') {
  return { id, employeeId: 'a', status: 'BOOKED', startOn: DAY, endOn: DAY, leaveType, dayPart }
}

function renderRow(leave: unknown[], events: AttendanceEvent[] = []) {
  teamLeave.data = leave
  render(
    <TeamAttendanceOverview
      day={DAY}
      today={DAY}
      timezone='Europe/Vienna'
      employeeNames={new Map([['a', 'Anna']])}
      events={events}
      isLoading={false}
      hasError={false}
      selectedEmployeeId=''
      onSelectEmployee={() => undefined}
    />,
  )
  return within(screen.getByTestId('team-attendance-row-a'))
}

describe('TeamAttendanceOverview absences', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })
  afterEach(cleanup)

  it.each([
    ['VACATION', 'Urlaub', 'Vacation'],
    ['TIME_OFF_IN_LIEU', 'Zeitausgleich', 'Time off in lieu'],
    ['SICK', 'Krankenstand', 'Sick leave'],
    ['SPECIAL', 'Sonderurlaub', 'Special leave'],
    ['VOCATIONAL_SCHOOL', 'Berufsschule', 'Vocational school'],
    ['OTHER', 'Sonstiges', 'Other'],
    ['ABSENT', 'Abwesend', 'Absent'],
  ] as const)('WHEN the absence is %s THEN the row names it in DE and EN', async (type, de, en) => {
    expect(renderRow([booking('l1', type)]).getByText(de)).toBeInTheDocument()
    cleanup()
    await changeUiLanguage('en')
    expect(renderRow([booking('l1', type)]).getByText(en)).toBeInTheDocument()
  })

  it('WHEN the absence is a half day THEN the row says which half, also next to a punch', () => {
    const punch = {
      id: 'e1', employeeId: 'a', type: 'CLOCK_IN', occurredAt: '2026-12-01T11:00:00Z', voided: false, needsReview: false,
    } as AttendanceEvent
    const row = renderRow([booking('l1', 'TIME_OFF_IN_LIEU', 'MORNING')], [punch])

    expect(row.getByText('Zeitausgleich · Vormittag')).toBeInTheDocument()
    expect(row.getByText('Eingestempelt')).toBeInTheDocument()
  })

  it('WHEN two half days are booked THEN both show, morning first', () => {
    const row = renderRow([booking('l2', 'SICK', 'AFTERNOON'), booking('l1', 'VACATION', 'MORNING')])

    expect(row.getAllByText(/ · /).map((badge) => badge.textContent)).toEqual([
      'Urlaub · Vormittag',
      'Krankenstand · Nachmittag',
    ])
  })

  it('WHEN nothing is booked THEN the row says not punched', () => {
    expect(renderRow([]).getByText('Nicht gestempelt')).toBeInTheDocument()
  })
})

describe('TeamAttendanceOverview name search (AUT-3026)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })
  afterEach(cleanup)

  function renderTeam() {
    teamLeave.data = []
    render(
      <TeamAttendanceOverview
        day={DAY}
        today={DAY}
        timezone='Europe/Vienna'
        employeeNames={new Map([['a', 'Lukas Hofer'], ['b', 'Stefan Wallner']])}
        events={[]}
        isLoading={false}
        hasError={false}
        selectedEmployeeId=''
        onSelectEmployee={() => undefined}
      />,
    )
    return (value: string) => fireEvent.change(screen.getByRole('searchbox', { name: 'Im Team suchen' }), { target: { value } })
  }

  it('WHEN a name is typed in any word order THEN only that person is listed, with the hit count', () => {
    renderTeam()('wallner stef')

    expect(screen.getByTestId('team-attendance-row-b')).toBeInTheDocument()
    expect(screen.queryByTestId('team-attendance-row-a')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('1 Treffer')
  })

  it('WHEN nobody matches THEN the list says so once, and clearing shows everyone', () => {
    const search = renderTeam()
    search('xyz')

    expect(screen.getByText('Keine Treffer')).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()

    search('')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByText('Keine Treffer')).not.toBeInTheDocument()
  })
})
