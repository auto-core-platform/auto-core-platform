import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import HrEmployeesPage from '@/pages/hr/HrEmployeesPage'
import { registerGermanUiForTests } from '@/test/german-ui'
import { i18n } from '@/lib/i18n'
import deHr from '../../../../../locales/de/hr.json'
import { EntityActionConfirmHost } from './action-confirm-host'
import { executeEntityAction, filterEntityActions } from './entity-action'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import {
  createHrEmployeeActions,
  createHrEmployeeDeactivateAction,
  createHrLeaveCancelAction,
  createHrLeavePageActions,
  leaveCancelDescription,
} from './hr-actions'
import baseline from './registry-parity.baseline.json'

registerGermanUiForTests()

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeRole: 'ADMIN' }, isLoading: false }),
}))

vi.mock('@/components/hr/EmployeeTable', () => ({
  EmployeeTable: ({ createOpen }: { createOpen: boolean }) => (
    <div data-testid="employee-table" data-create-open={String(createOpen)} />
  ),
}))

const hrT = ((key: string) => key) as TFunction<'hr'>

describe('leaveCancelDescription (AUT-1433)', () => {
  const t = i18n.getFixedT('de', 'hr') as TFunction<'hr'>
  const summary = { employeeName: 'Florian Brandl', startOn: '2027-01-11', endOn: '2027-01-12', minutesCharged: 960, avgMinutesPerWorkday: 480 }

  it('credits the days back for vacation', () => {
    expect(leaveCancelDescription(t, { ...summary, leaveType: 'VACATION' })).toBe(
      'Urlaub von Florian Brandl, 11.01.2027–12.01.2027 (2 Tage) stornieren? Die Tage werden dem Resturlaub gutgeschrieben.',
    )
  })

  it('names the type and promises no credit for other types', () => {
    expect(leaveCancelDescription(t, { ...summary, leaveType: 'SICK' })).toBe('Krankenstand von Florian Brandl, 11.01.2027–12.01.2027 stornieren?')
  })
})

describe('HR registry actions (AUT-708)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('has no grandfathered buttons on HrEmployeesPage or HrLeavePage', () => {
    expect(
      baseline.filter((entry) => /^pages\/hr\/Hr(Employees|Leave)Page\.tsx/.test(entry)),
    ).toEqual([])
  })

  it.each([
    { role: 'OWNER', expected: ['hrEmployee.create', 'hrLeave.book', 'hrLeave.yearEnd', 'hrLeave.previousMonth', 'hrLeave.nextMonth', 'hrLeave.currentMonth', 'hrLeave.previousYear', 'hrLeave.nextYear'] },
    { role: 'ADMIN', expected: ['hrEmployee.create', 'hrLeave.book', 'hrLeave.yearEnd', 'hrLeave.previousMonth', 'hrLeave.nextMonth', 'hrLeave.currentMonth', 'hrLeave.previousYear', 'hrLeave.nextYear'] },
    { role: 'SALES', expected: ['hrLeave.book', 'hrLeave.previousMonth', 'hrLeave.nextMonth', 'hrLeave.currentMonth', 'hrLeave.previousYear', 'hrLeave.nextYear'] },
    { role: 'TECH', expected: ['hrLeave.book', 'hrLeave.previousYear', 'hrLeave.nextYear'] },
    { role: null, expected: [] },
  ] as { role: FixtureRole | null; expected: string[] }[])('gates HR actions by role ($role)', ({ role, expected }) => {
    const actions = [
      createHrEmployeeActions(hrT).create,
      ...Object.values(createHrLeavePageActions(hrT)),
    ]
    expect(filterEntityActions(actions, accessForRole(role), {}).map((action) => action.id)).toEqual(expected)
  })

  it('opens the create employee dialog via ?action=hrEmployee.create from Cmd+K', () => {
    const navigate = vi.fn()
    executeEntityAction(createHrEmployeeActions(hrT).create, {}, { navigate })
    expect(navigate).toHaveBeenCalledWith('/hr/employees?action=hrEmployee.create', {
      replace: false,
    })

    render(
      <MemoryRouter initialEntries={['/hr/employees?action=hrEmployee.create']}>
        <Routes>
          <Route path="/hr/employees" element={<HrEmployeesPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByTestId('employee-table')).toHaveAttribute('data-create-open', 'true')
  })

  it('navigates to ?action=hrLeave.book when booking leave from Cmd+K', () => {
    const navigate = vi.fn()
    executeEntityAction(createHrLeavePageActions(hrT).book, {}, { navigate })
    expect(navigate).toHaveBeenCalledWith('/hr/leave?action=hrLeave.book', {
      replace: false,
    })
  })

  it('names employee, period and days in the cancel question and passes the optional reason (AUT-1430)', async () => {
    const onCancel = vi.fn()
    const cancelAction = createHrLeaveCancelAction(i18n.getFixedT('de', 'hr') as TFunction<'hr'>)
    const record = {
      id: 'leave-1',
      summary: {
        employeeName: 'Thomas Brunner',
        startOn: '2026-12-14',
        endOn: '2026-12-18',
        minutesCharged: 2400,
        avgMinutesPerWorkday: 480,
      },
      canCancel: true,
      canEdit: true,
    }

    render(<EntityActionConfirmHost />)

    act(() => {
      executeEntityAction(cancelAction, record, { onCancel, onEdit: vi.fn() })
    })

    expect(onCancel).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(deHr.leave.cancelConfirmTitle)
    expect(dialog).toHaveTextContent(
      'Urlaub von Thomas Brunner, 14.12.2026–18.12.2026 (5 Tage) stornieren? Die Tage werden dem Resturlaub gutgeschrieben.',
    )

    fireEvent.change(screen.getByLabelText(deHr.leave.cancelReasonLabel), { target: { value: '  Termin verschoben ' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.leave.cancel }))
    expect(onCancel).toHaveBeenCalledWith('leave-1', 'Termin verschoben')
  })

  it('cancels without a reason and shows minutes while the workday is unknown', () => {
    const onCancel = vi.fn()
    const cancelAction = createHrLeaveCancelAction(i18n.getFixedT('de', 'hr') as TFunction<'hr'>)

    render(<EntityActionConfirmHost />)

    act(() => {
      executeEntityAction(
        cancelAction,
        {
          id: 'leave-1',
          summary: { employeeName: 'Anna', startOn: '2026-12-14', endOn: '2026-12-14', minutesCharged: 480, avgMinutesPerWorkday: 0 },
          canCancel: true,
          canEdit: true,
        },
        { onCancel, onEdit: vi.fn() },
      )
    })

    expect(screen.getByRole('alertdialog')).toHaveTextContent('(480 Min.)')
    fireEvent.click(screen.getByRole('button', { name: deHr.leave.cancel }))
    expect(onCancel).toHaveBeenCalledWith('leave-1', undefined)
  })
})

describe('HR employee deactivate action (AUT-2263)', () => {
  it('offers Deaktivieren to active employees for roles that may update employees', () => {
    const action = createHrEmployeeDeactivateAction(hrT)
    const onDeactivate = vi.fn()
    expect(action.label).toBe('employees.deactivate')
    expect(action.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(action.isAllowed(accessForRole('TECH'))).toBe(false)
    expect(action.isAllowed(accessForRole(null))).toBe(false)
    expect(action.isEnabled({ id: 'e1', isActive: true })).toBe(true)
    expect(action.isEnabled({ id: 'e1', isActive: false })).toBe(false)
    action.run({ id: 'e1', isActive: true }, { onDeactivate })
    expect(onDeactivate).toHaveBeenCalledWith('e1')
  })

  it('is listed in the Cmd+K context of the focused employee row', () => {
    const items = mapRegistryActionsToPalette(
      [createHrEmployeeDeactivateAction(hrT)],
      accessForRole('ADMIN'),
      { id: 'e1', isActive: true },
      { onDeactivate: vi.fn() },
      () => 'desc',
    )
    expect(items.map((item) => item.id)).toEqual(['hrEmployee.deactivate'])
  })
})
