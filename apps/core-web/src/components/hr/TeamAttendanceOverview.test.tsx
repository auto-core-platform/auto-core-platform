import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AttendanceEvent, LeaveRequest } from '@/api/hr'
import { changeUiLanguage } from '@/lib/i18n'

import { TeamAttendanceOverview } from './TeamAttendanceOverview'

const teamLeave = vi.hoisted(() => ({ data: [] as unknown[] }))
const homeSites = vi.hoisted(() => ({ data: undefined as object | undefined }))

vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'grz' } }) }))

vi.mock('@/api/hr', () => ({
  useTeamLeave: () => ({ data: teamLeave.data }),
  useHrAttendanceDayTotals: () => ({ data: [], isLoading: false, error: null }),
  useHrAttendanceHomeSites: () => ({ data: homeSites.data, isLoading: false }),
}))

const inRouter = (ui: ReactElement, url = '/hr/clock') => render(<MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>)

const DAY = '2026-12-01'

function booking(id: string, leaveType: LeaveRequest['leaveType'], dayPart: LeaveRequest['dayPart'] = 'FULL') {
  return { id, employeeId: 'a', status: 'BOOKED', startOn: DAY, endOn: DAY, leaveType, dayPart }
}

function renderRow(leave: unknown[], events: AttendanceEvent[] = []) {
  teamLeave.data = leave
  inRouter(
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
    inRouter(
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

describe('TeamAttendanceOverview home site (AUT-3027)', () => {
  const twoSites = {
    sites: [{ id: 'main', name: 'Wien' }, { id: 'grz', name: 'Graz' }],
    employees: [
      { employeeId: 'a', siteId: 'main', siteName: 'Wien' },
      { employeeId: 'b', siteId: 'grz', siteName: 'Graz' },
    ],
  }

  beforeEach(async () => {
    await changeUiLanguage('de')
    teamLeave.data = []
    homeSites.data = twoSites
  })
  afterEach(() => {
    cleanup()
    homeSites.data = undefined
  })

  const team = (url?: string, names = new Map([['a', 'Anna'], ['b', 'Bernd']])) =>
    inRouter(
      <TeamAttendanceOverview day={DAY} today={DAY} timezone='Europe/Vienna' employeeNames={names} events={[]} isLoading={false} hasError={false} selectedEmployeeId='' onSelectEmployee={() => undefined} />,
      url,
    )
  const row = (id: string) => screen.queryByTestId(`team-attendance-row-${id}`)

  it('WHEN the company has two sites THEN only the active site is preselected and shown with its name', () => {
    team()

    expect(screen.getByRole('combobox', { name: 'Standort' })).toHaveTextContent('Graz')
    expect(row('a')).not.toBeInTheDocument()
    expect(row('b')).toHaveTextContent('Graz')
  })

  it('WHEN all sites are chosen THEN everyone shows with their site, also without one', () => {
    team('/hr/clock?site=all', new Map([['a', 'Anna'], ['b', 'Bernd'], ['c', 'Clara']]))

    expect(row('a')).toHaveTextContent('Wien')
    expect(row('b')).toHaveTextContent('Graz')
    expect(row('c')).toHaveTextContent('Ohne Standort')
  })

  it('WHEN nobody belongs to the site THEN the empty state shows', () => {
    team('/hr/clock?site=grz', new Map([['a', 'Anna']]))

    expect(screen.getByText('Keine Mitarbeiter in dieser Ansicht.')).toBeInTheDocument()
  })

  it('WHEN the company has one site THEN there is no filter and no site name', () => {
    homeSites.data = { sites: [twoSites.sites[0]], employees: twoSites.employees }
    team()

    expect(screen.queryByRole('combobox', { name: 'Standort' })).not.toBeInTheDocument()
    expect(row('a')).not.toHaveTextContent('Wien')
    expect(row('b')).toBeInTheDocument()
  })

  it('WHEN the sites cannot be loaded THEN the whole team shows without a filter', () => {
    homeSites.data = undefined
    team()

    expect(screen.queryByRole('combobox', { name: 'Standort' })).not.toBeInTheDocument()
    expect(row('a')).toBeInTheDocument()
    expect(row('b')).toBeInTheDocument()
  })
})
