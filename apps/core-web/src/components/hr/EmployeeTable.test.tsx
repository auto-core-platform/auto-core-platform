import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

import type { Employee } from '@/api/employees'
import { useCreateEmployee, useDeleteEmployee, useEmployees, useUpdateEmployee } from '@/api/employees'
import { usePatchLeaveBalance, useEmployeeWorkSchedule } from '@/api/hr'
import { useTenantMembers } from '@/api/tenant-members'
import deCommon from '../../../../../locales/de/common.json'
import deHr from '../../../../../locales/de/hr.json'
import { can } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { triggerBlobDownload } from '@/lib/download'
import { EmployeeTable } from './EmployeeTable'

registerGermanUiForTests()

vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))

// Matches apps/core-api/test/tenant-test-utils.ts
const HR_TEST_ANNUAL_LEAVE_MINUTES = 12875
const HR_TEST_CARRYOVER_3_MINUTES = 1545
const HR_TEST_CARRYOVER_3_DAYS = 3
const HR_TEST_CARRYOVER_4_MINUTES = 2060
const HR_TEST_CARRYOVER_4_DAYS = 4
const HR_TEST_REMAINING_22_MINUTES = 11330
const HR_TEST_AVG_WORKDAY_MINUTES = 515

const daysText = (days: number) => deHr.leaveMinutes.days_other.replace('{{days}}', String(days))
const remainingChip = daysText(22)

const scheduleDays = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isWorking: weekday <= 5,
  startTime: weekday <= 5 ? '08:00' : null,
  endTime: weekday <= 5 ? '16:35' : null,
  breakMinutes: 0,
}))

const employeeFixture: Employee = {
  id: 'employee-1',
  name: 'Ada Lovelace',
  role: 'MECHANIC',
  plannable: true,
  isActive: true,
  sortOrder: 1,
  userId: 'user-uuid-1',
  motherLanguageCode: 'en-US',
  hiredOn: '2024-03-01',
  annualLeaveMinutes: HR_TEST_ANNUAL_LEAVE_MINUTES,
  carryoverMinutes: HR_TEST_CARRYOVER_3_MINUTES,
  leaveBalanceYear: 2025,
  remainingLeaveMinutes: HR_TEST_REMAINING_22_MINUTES,
  entitledLeaveMinutes: HR_TEST_ANNUAL_LEAVE_MINUTES,
  averageWorkdayMinutes: HR_TEST_AVG_WORKDAY_MINUTES,
  leaveCountry: 'AT',
  leaveEntitlementMonths: 12,
  leaveRaiseMinutes: null,
  createdAt: '2024-03-01T00:00:00.000Z',
  updatedAt: '2024-03-01T00:00:00.000Z',
}

const employeeWithoutHireDate: Employee = {
  ...employeeFixture,
  id: 'employee-2',
  name: 'Grace Hopper',
  hiredOn: null,
}

const employeeWithoutCarryover: Employee = {
  ...employeeFixture,
  id: 'employee-3',
  name: 'Katherine Johnson',
  carryoverMinutes: 0,
  leaveBalanceYear: 2024,
}

// Simulates the server: mutations change this row, the (mocked) list query returns it on re-render.
let serverEmployee: Employee = employeeFixture
const usedLeaveMinutes = (employee: Employee) =>
  employee.annualLeaveMinutes + employee.carryoverMinutes - employee.remainingLeaveMinutes

const updateEmployee = vi.fn()
const patchLeaveBalance = vi.fn().mockImplementation(
  ({ data }: { data: { year: number; carryoverMinutes: number } }) => {
    serverEmployee = {
      ...serverEmployee,
      carryoverMinutes: data.carryoverMinutes,
      remainingLeaveMinutes:
        serverEmployee.annualLeaveMinutes + data.carryoverMinutes - usedLeaveMinutes(serverEmployee),
    }
    return Promise.resolve({
      id: 'balance-1',
      employeeId: employeeFixture.id,
      year: data.year,
      allowanceMinutes: HR_TEST_ANNUAL_LEAVE_MINUTES,
      carryoverMinutes: data.carryoverMinutes,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
  },
)

vi.mock('@/api/employees', () => ({
  useEmployees: vi.fn(),
  useCreateEmployee: vi.fn(),
  useDeleteEmployee: vi.fn(),
  useUpdateEmployee: vi.fn(),
  useEmployeeOpenOrders: () => ({ data: { count: 0, orders: [] }, isLoading: false, isError: false }),
}))

// A company with one site: nothing about sites is shown (EmployeeTable.site.test.tsx covers two).
vi.mock('@/api/sites', () => ({
  useSiteDirectory: () => ({ data: [] }),
  useMySites: () => ({ data: [] }),
}))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: undefined }),
}))

vi.mock('@/api/tenant-members', () => ({
  useTenantMembers: vi.fn(),
}))

vi.mock('@/api/hr', () => ({
  usePatchLeaveBalance: vi.fn(),
  useEmployeeWorkSchedule: vi.fn(),
}))

vi.mock('@/api/inspector-evidence', () => ({
  useInspectorEvidenceList: vi.fn(() => ({
    isLoading: false,
    data: { data: [] },
  })),
  useInspectorEvidenceAssessment: vi.fn(() => ({
    isLoading: false,
    data: undefined,
  })),
}))

const session = vi.hoisted(() => ({ role: 'OWNER' as FixtureRole }))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
}))

vi.mock('@/components/hr/WorkScheduleEditor', () => ({
  WorkScheduleEditor: () => <div data-testid='work-schedule-editor' />,
}))

vi.mock('@/api/search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/search')>()),
  fetchSearchGroups: async function* () {},
}))

const ALL_COLUMNS_URL = '/hr/employees?cols=motherLanguageCode,sortOrder,hiredOn,annualLeaveMinutes'

function renderEmployeeTable(role: 'OWNER' | 'ADMIN' | 'SALES' | 'DEMO', url: string | undefined = ALL_COLUMNS_URL) {
  session.role = role
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={url ? [url] : undefined}>
        <EmployeeTable
          canEditHr={can(accessForRole(session.role), 'hr.leave_balance.update')}
          createOpen={false}
          onCreateOpenChange={vi.fn()}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const memberFixture = {
  id: 'member-1',
  tenantId: 'tenant-1',
  userId: 'user-uuid-1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  role: 'TECH',
  isActive: true,
  createdAt: '2024-03-01T00:00:00.000Z',
  updatedAt: '2024-03-01T00:00:00.000Z',
}

beforeEach(() => {
  vi.mocked(useTenantMembers).mockReturnValue({
    data: { data: [memberFixture], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } },
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useTenantMembers>)
  serverEmployee = employeeFixture
  updateEmployee.mockImplementation(({ data }: { data: { annualLeaveMinutes?: number } }) => {
    const annualLeaveMinutes = data.annualLeaveMinutes ?? serverEmployee.annualLeaveMinutes
    serverEmployee = {
      ...serverEmployee,
      annualLeaveMinutes,
      remainingLeaveMinutes: annualLeaveMinutes + serverEmployee.carryoverMinutes - usedLeaveMinutes(serverEmployee),
    }
    return Promise.resolve(serverEmployee)
  })
  vi.mocked(useEmployees).mockImplementation(
    () =>
      ({
        data: { data: [serverEmployee], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } },
        isLoading: false,
      }) as ReturnType<typeof useEmployees>,
  )
  vi.mocked(useCreateEmployee).mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  } as unknown as ReturnType<typeof useCreateEmployee>)
  vi.mocked(useDeleteEmployee).mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  } as unknown as ReturnType<typeof useDeleteEmployee>)
  vi.mocked(useUpdateEmployee).mockReturnValue({
    mutateAsync: updateEmployee,
    isPending: false,
  } as unknown as ReturnType<typeof useUpdateEmployee>)
  vi.mocked(useEmployeeWorkSchedule).mockReturnValue({
    isSuccess: true,
    data: {
      current: {
        id: 'schedule-1',
        effectiveFrom: '2024-03-01',
        createdAt: '2024-03-01T00:00:00.000Z',
        updatedAt: '2024-03-01T00:00:00.000Z',
        days: scheduleDays.map((day, index) => ({ ...day, id: `day-${index}` })),
      },
      history: [],
    },
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useEmployeeWorkSchedule>)
  vi.mocked(usePatchLeaveBalance).mockReturnValue({
    mutateAsync: patchLeaveBalance,
    isPending: false,
  } as unknown as ReturnType<typeof usePatchLeaveBalance>)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** The leave section is collapsed by default; expand it once, then return its save button. */
async function findLeaveSaveButton() {
  const toggle = await screen.findByRole('button', {
    name: new RegExp(`^${deHr.employees.detailSheet.sections.leave}\\s*(${deHr.employees.detailSheet.unsaved})?$`),
  })
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle)
  return screen.getByRole('button', { name: deHr.employees.detailSheet.saveLeave })
}

describe('EmployeeTable', () => {
  it('names the sort order column "Position im Planer" when shown', () => {
    renderEmployeeTable('OWNER')

    expect(screen.getByText('Position im Planer')).toBeInTheDocument()
  })

  it('shows only the core columns by default', () => {
    renderEmployeeTable('OWNER', '')

    expect(screen.getByText(deHr.employees.columns.name)).toBeInTheDocument()
    expect(screen.getByText(deHr.employees.columns.role)).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: new RegExp(deHr.employees.columns.active) })).toBeInTheDocument()
    expect(screen.getByText(deHr.employees.columns.remainingDays)).toBeInTheDocument()
    expect(screen.getByText(deHr.employees.columns.login)).toBeInTheDocument()
    expect(screen.queryByText(deHr.employees.columns.motherLanguage)).not.toBeInTheDocument()
    expect(screen.queryByText(deHr.employees.columns.sortOrder)).not.toBeInTheDocument()
    expect(screen.queryByText(deHr.employees.columns.hireDate)).not.toBeInTheDocument()
    expect(screen.queryByText(deHr.employees.columns.leaveDays)).not.toBeInTheDocument()
  })

  it('renders the extended employee roster columns and values', () => {
    renderEmployeeTable('OWNER')

    expect(screen.getByText(deHr.employees.columns.hireDate)).toBeInTheDocument()
    expect(screen.getByText(deHr.employees.columns.leaveDays)).toBeInTheDocument()
    expect(screen.getByText(deHr.employees.columns.remainingDays)).toBeInTheDocument()
    expect(screen.getByText(deHr.employees.columns.login)).toBeInTheDocument()
    expect(screen.getByText('2024-03-01')).toBeInTheDocument()
    expect(screen.getByText(daysText(25))).toBeInTheDocument()
    expect(screen.getByText(deHr.employees.roles.MECHANIC)).toBeInTheDocument()
    expect(screen.getByText(remainingChip)).toBeInTheDocument()
    expect(screen.queryByText(/11330|12875/)).not.toBeInTheDocument()
    expect(screen.getByText('Ada Lovelace (ada@example.com)')).toBeInTheDocument()
    expect(screen.queryByText('user-uuid-1')).not.toBeInTheDocument()
  })

  it('shows only active employees by default and queries without inactive ones', () => {
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [employeeFixture, { ...employeeFixture, id: 'emp-gone', name: 'Gone Person', isActive: false }],
        meta: { total: 2, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)

    renderEmployeeTable('OWNER')

    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
    expect(screen.queryByText('Gone Person')).not.toBeInTheDocument()
    expect(vi.mocked(useEmployees)).toHaveBeenCalledWith(
      expect.objectContaining({ includeInactive: false, fetchAll: true }),
    )
    expect(screen.getByTestId('employee-filter-status')).toBeInTheDocument()
    expect(screen.getByTestId('employee-filter-role')).toBeInTheDocument()
  })

  it('AUT-2449: WHEN a mechanic has no linked account THEN no row badge is shown', () => {
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [{ ...employeeFixture, userId: null }],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)

    renderEmployeeTable('OWNER')

    expect(screen.getByText(deHr.employees.notLinked)).toBeInTheDocument()
    expect(screen.queryByTestId('employee-account-row-warning')).not.toBeInTheDocument()
    expect(screen.queryByText(/Ohne Konto: keine Warteschlange/)).not.toBeInTheDocument()
  })

  it('AUT-2593: active rows carry no "Aktiv" badge and a non-mechanic without account no "Nicht verknüpft"', () => {
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [
          { ...employeeFixture, id: 'e-office', name: 'Office Person', role: 'SALES', userId: null },
        ],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)

    renderEmployeeTable('OWNER')

    expect(screen.getByText('Office Person')).toBeInTheDocument()
    expect(screen.queryByText(deHr.employees.notLinked)).not.toBeInTheDocument()
    expect(within(screen.getAllByRole('row').find((row) => row.textContent?.includes('Office Person'))!).queryByText('Aktiv')).not.toBeInTheDocument()
  })

  it('does not load accounts for roles without employee.update and never shows a UUID', () => {
    vi.mocked(useTenantMembers).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useTenantMembers>)
    renderEmployeeTable('DEMO')

    expect(vi.mocked(useTenantMembers)).toHaveBeenCalledWith(expect.anything(), { enabled: false })
    expect(screen.queryByText('user-uuid-1')).not.toBeInTheDocument()
    expect(screen.getByText(deHr.employees.account.linked)).toBeInTheDocument()
  })

  function mockLinkedEmployee(userDisplayName: string | null = 'Lukas Hofer') {
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [{ ...employeeFixture, userEmail: 'tablet-mechanic@auto.core.at', userDisplayName }],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)
  }

  it('shows the account e-mail from the API for roles without account list access', () => {
    mockLinkedEmployee(null)
    renderEmployeeTable('DEMO')

    expect(screen.getByText('tablet-mechanic@auto.core.at')).toBeInTheDocument()
    expect(screen.queryByText('user-uuid-1')).not.toBeInTheDocument()
  })

  it('exports the account e-mail, not the UUID, in the CSV', async () => {
    mockLinkedEmployee()
    renderEmployeeTable('DEMO')

    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.exportCsv }))

    const calls = vi.mocked(triggerBlobDownload).mock.calls
    const csv = await calls[calls.length - 1][0].text()
    expect(csv).toContain(deHr.employees.columns.login)
    expect(csv).toMatch(/;tablet-mechanic@auto\.core\.at$/)
    expect(csv).not.toContain('Lukas Hofer')
    expect(csv).not.toContain('user-uuid-1')
  })

  it('exports an empty account cell without hint text and the remaining leave as a plain number of days', async () => {
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [{ ...employeeFixture, userId: null, userEmail: null, userDisplayName: null, remainingLeaveMinutes: 12000, averageWorkdayMinutes: 480 }],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)
    renderEmployeeTable('DEMO')

    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.exportCsv }))

    const calls = vi.mocked(triggerBlobDownload).mock.calls
    const csv = await calls[calls.length - 1][0].text()
    const row = csv.trim().split(/\r?\n/)[1]
    expect(row).not.toContain(deHr.employees.notLinked)
    expect(row).not.toContain('Min.')
    expect(row).not.toContain('Tage')
    expect(row.split(';')).toContain('25')
    expect(row.endsWith(';')).toBe(true)
  })

  it('finds an employee by account e-mail but not by the UUID', () => {
    mockLinkedEmployee()
    renderEmployeeTable('DEMO')
    const search = screen.getByPlaceholderText(deHr.employees.searchPlaceholder)

    fireEvent.change(search, { target: { value: 'tablet-mechanic' } })
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'user-uuid' } })
    expect(screen.queryByText('Ada Lovelace')).not.toBeInTheDocument()
  })

  it('tapping the employee name opens the detail sheet', async () => {
    renderEmployeeTable('OWNER')

    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }))

    expect(await screen.findByLabelText(deHr.employees.detailSheet.carryoverAria)).toBeInTheDocument()
  })

  it('opens the detail sheet from ?employee=<id> (shared link)', async () => {
    renderEmployeeTable('OWNER', `${ALL_COLUMNS_URL}&employee=employee-1`)

    expect(await screen.findByLabelText(deHr.employees.detailSheet.carryoverAria)).toBeInTheDocument()
  })

  it('ignores an unknown ?employee id and keeps the sheet closed', async () => {
    renderEmployeeTable('OWNER', `${ALL_COLUMNS_URL}&employee=does-not-exist`)

    expect(await screen.findByRole('button', { name: 'Ada Lovelace' })).toBeInTheDocument()
    expect(screen.queryByLabelText(deHr.employees.detailSheet.carryoverAria)).not.toBeInTheDocument()
  })

  it('the row menu lists Details and opens the detail sheet', async () => {
    renderEmployeeTable('OWNER')

    fireEvent.contextMenu(screen.getByText('Ada Lovelace (ada@example.com)'))
    fireEvent.click(await screen.findByRole('button', { name: deHr.employees.details }))

    expect(await screen.findByLabelText(deHr.employees.detailSheet.carryoverAria)).toBeInTheDocument()
  })

  it('OWNER renames via the pencil without opening the detail sheet', async () => {
    renderEmployeeTable('OWNER')

    fireEvent.click(screen.getByRole('button', { name: deHr.employees.rename }))
    const input = screen.getByLabelText(deHr.employees.rename)
    fireEvent.change(input, { target: { value: 'Ada King' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(updateEmployee).toHaveBeenCalledWith({ id: employeeFixture.id, data: { name: 'Ada King' } })
    })
    expect(screen.queryByLabelText(deHr.employees.detailSheet.carryoverAria)).not.toBeInTheDocument()
  })

  it('DEMO (read only) sees name, role, language, status and sort order as plain text', () => {
    renderEmployeeTable('DEMO')

    expect(screen.getByRole('button', { name: 'Ada Lovelace' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.employees.rename })).not.toBeInTheDocument()
    const row = screen.getByText('Ada Lovelace').closest('tr') as HTMLElement
    expect(within(row).queryByRole('combobox')).not.toBeInTheDocument()
    expect(within(row).getByText(String(employeeFixture.sortOrder))).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: String(employeeFixture.sortOrder) })).not.toBeInTheDocument()
    expect(screen.getByText(deHr.employees.roles.MECHANIC)).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /Aktiv/ })).not.toBeInTheDocument()
    expect(within(row).queryByLabelText(deHr.employees.columns.hireDate)).not.toBeInTheDocument()
  })

  it('DEMO sees no deactivate action on an active row, OWNER does', () => {
    renderEmployeeTable('DEMO')
    fireEvent.contextMenu(screen.getByText('Ada Lovelace'))
    expect(screen.queryByText(deHr.employees.deactivate)).not.toBeInTheDocument()
    cleanup()

    renderEmployeeTable('OWNER')
    fireEvent.contextMenu(screen.getByText('Ada Lovelace'))
    expect(screen.getByText(deHr.employees.deactivate)).toBeInTheDocument()
  })

  it.each([
    { role: 'DEMO', canDelete: false },
    { role: 'SALES', canDelete: false },
    { role: 'ADMIN', canDelete: true },
  ] as const)('inactive row: $role sees delete = $canDelete', ({ role, canDelete }) => {
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [{ ...employeeFixture, isActive: false }],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)
    renderEmployeeTable(role, '/?filter_status=all')
    fireEvent.contextMenu(screen.getByText('Ada Lovelace'))
    expect(screen.queryByText(deHr.employees.deletePermanently) !== null).toBe(canDelete)
    expect(screen.queryByText(deHr.employees.deactivate)).not.toBeInTheDocument()
  })

  it.each(['OWNER', 'ADMIN'] as const)('%s: the list has no editable role, language, status, date or leave field', (role) => {
    renderEmployeeTable(role)

    const table = within(screen.getByRole('table'))
    expect(table.queryAllByRole('combobox')).toHaveLength(0)
    expect(table.queryAllByRole('spinbutton')).toHaveLength(0)
    expect(table.queryAllByRole('switch')).toHaveLength(0)
    expect(screen.getByRole('table').querySelectorAll('input[type="date"]')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: deHr.employees.notSet })).not.toBeInTheDocument()
    fireEvent.click(screen.getByText(deHr.employees.roles.MECHANIC))
    expect(updateEmployee).not.toHaveBeenCalled()
  })

  describe('SALES colleague view (AUT-3057)', () => {
    it('shows name and role only, without login, leave or any other column', () => {
      renderEmployeeTable('SALES')

      const table = within(screen.getByRole('table'))
      expect(table.getByText('Ada Lovelace')).toBeInTheDocument()
      expect(table.getByText(deHr.employees.roles.MECHANIC)).toBeInTheDocument()
      for (const column of ['login', 'remainingDays', 'leaveDays', 'hireDate', 'motherLanguage', 'sortOrder'] as const) {
        expect(table.queryByText(deHr.employees.columns[column])).not.toBeInTheDocument()
      }
      expect(table.queryByText('ada@example.com', { exact: false })).not.toBeInTheDocument()
    })

    it('has no rename, detail, row action or account list request', () => {
      renderEmployeeTable('SALES')

      expect(screen.queryByRole('button', { name: 'Ada Lovelace' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: deHr.employees.rename })).not.toBeInTheDocument()
      fireEvent.contextMenu(screen.getByText('Ada Lovelace'))
      expect(screen.queryByText(deHr.employees.details)).not.toBeInTheDocument()
      expect(screen.queryByText(deHr.employees.deactivate)).not.toBeInTheDocument()
      fireEvent.click(screen.getByText('Ada Lovelace'))
      expect(screen.queryByTestId('employee-detail-sheet')).not.toBeInTheDocument()
      expect(vi.mocked(useTenantMembers)).toHaveBeenCalledWith(expect.anything(), { enabled: false })
    })

    it('keeps the sheet closed on a shared ?employee link', async () => {
      renderEmployeeTable('SALES', `/hr/employees?employee=${employeeFixture.id}`)

      await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument())
      expect(screen.queryByTestId('employee-detail-sheet')).not.toBeInTheDocument()
    })
  })

  it('empty state: missing hire date reads as Not set text', () => {
    vi.mocked(useEmployees).mockReturnValue({
      data: { data: [employeeWithoutHireDate], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)
    renderEmployeeTable('OWNER')

    expect(screen.getByText(deHr.employees.notSet)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.employees.notSet })).not.toBeInTheDocument()
  })

  it.each(['OWNER', 'ADMIN'] as const)('%s edits master data in the sheet and saves only on Save', async (role) => {
    renderEmployeeTable(role)
    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }))

    const hiredOn = await screen.findByLabelText(deHr.employees.columns.hireDate)
    const save = screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster })
    expect(save).toBeDisabled()

    fireEvent.change(hiredOn, { target: { value: '2026-02-03' } })
    fireEvent.change(screen.getByLabelText(deHr.employees.columns.sortOrder), { target: { value: '5' } })
    expect(updateEmployee).not.toHaveBeenCalled()

    fireEvent.click(save)
    await waitFor(() => {
      expect(updateEmployee).toHaveBeenCalledWith({
        id: employeeFixture.id,
        data: { hiredOn: '2026-02-03', sortOrder: 5 },
      })
    })
  })

  it('an invalid sort order blocks Save and shows the error', async () => {
    renderEmployeeTable('OWNER')
    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }))

    fireEvent.change(await screen.findByLabelText(deHr.employees.columns.sortOrder), { target: { value: '-3' } })

    expect(screen.getByRole('alert')).toHaveTextContent(deHr.employees.validation.sortOrderNonNegative)
    expect(screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster })).toBeDisabled()
  })

  it('a failed save keeps the input and does not close the form', async () => {
    updateEmployee.mockRejectedValueOnce(new Error('boom'))
    renderEmployeeTable('OWNER')
    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }))

    const sortOrder = await screen.findByLabelText(deHr.employees.columns.sortOrder)
    fireEvent.change(sortOrder, { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster }))

    await waitFor(() =>
      expect(updateEmployee).toHaveBeenCalledWith({ id: employeeFixture.id, data: { sortOrder: 7 } }),
    )
    expect(sortOrder).toHaveValue(7)
  })

  it('Aktiv = Nein opens the deactivate dialog first; the patch is sent only after confirming', async () => {
    renderEmployeeTable('OWNER')
    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }))

    const sortOrder = await screen.findByLabelText(deHr.employees.columns.sortOrder)
    fireEvent.change(sortOrder, { target: { value: '4' } })
    fireEvent.click(document.getElementById('employee-edit-active') as HTMLElement)
    fireEvent.click(await screen.findByRole('option', { name: deHr.employees.no }))
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster }))

    const dialog = await screen.findByTestId('employee-deactivate-dialog')
    expect(updateEmployee).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: deHr.employees.deactivateDialog.confirm }))
    await waitFor(() => {
      expect(updateEmployee).toHaveBeenCalledWith({ id: employeeFixture.id, data: { sortOrder: 4 } })
      expect(updateEmployee).toHaveBeenCalledWith({ id: employeeFixture.id, data: { isActive: false, lockLogin: true } })
    })
  })

  it('cancelling the deactivate dialog sends nothing and keeps the form dirty', async () => {
    renderEmployeeTable('OWNER')
    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }))

    await screen.findByLabelText(deHr.employees.columns.sortOrder)
    fireEvent.click(document.getElementById('employee-edit-active') as HTMLElement)
    fireEvent.click(await screen.findByRole('option', { name: deHr.employees.no }))
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster }))
    const dialog = await screen.findByTestId('employee-deactivate-dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))

    await waitFor(() => expect(screen.queryByTestId('employee-deactivate-dialog')).not.toBeInTheDocument())
    expect(updateEmployee).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster })).toBeEnabled()
  })

  it('shows the server remaining leave in the detail after saving the allowance days', async () => {
    renderEmployeeTable('ADMIN')

    fireEvent.click(screen.getByText(remainingChip))
    const allowanceInput = await screen.findByLabelText(deHr.employees.detailSheet.allowanceDays)
    const detailSheet = screen.getByTestId('employee-detail-sheet')
    expect(detailSheet.textContent).toContain(remainingChip)

    fireEvent.change(allowanceInput, { target: { value: '30' } })
    fireEvent.click((await findLeaveSaveButton()))

    // 22 days remaining, allowance 25 -> 30 days: 27 days.
    const expectedRemaining = daysText(27)
    await waitFor(() => {
      expect(updateEmployee).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('employee-detail-sheet').textContent).toContain(expectedRemaining)
    })
    expect(screen.getByTestId('employee-detail-sheet').textContent).not.toContain(remainingChip)
  })

  it.each(['OWNER', 'ADMIN'] as const)('%s can save current-year carryover from the employee sheet', async (role) => {
    renderEmployeeTable(role)

    fireEvent.click(screen.getByText(remainingChip))
    const carryoverInput = await screen.findByLabelText(deHr.employees.detailSheet.carryoverAria)
    fireEvent.change(carryoverInput, { target: { value: String(HR_TEST_CARRYOVER_4_DAYS) } })
    fireEvent.click((await findLeaveSaveButton()))

    await waitFor(() => {
      expect(patchLeaveBalance).toHaveBeenCalledWith({
        employeeId: employeeFixture.id,
        data: {
          year: employeeFixture.leaveBalanceYear,
          carryoverMinutes: HR_TEST_CARRYOVER_4_MINUTES,
        },
      })
    })
  })

  it('does not reset existing carryover when the employee sheet is saved unchanged', async () => {
    renderEmployeeTable('OWNER')

    fireEvent.click(screen.getByText(remainingChip))
    const carryoverInput = await screen.findByLabelText(deHr.employees.detailSheet.carryoverAria)
    expect(carryoverInput).toHaveValue(HR_TEST_CARRYOVER_3_DAYS)

    fireEvent.click((await findLeaveSaveButton()))

    expect(patchLeaveBalance).not.toHaveBeenCalled()
  })

  it('allows carryover to be changed back after a successful save', async () => {
    renderEmployeeTable('OWNER')

    fireEvent.click(screen.getByText(remainingChip))
    const carryoverInput = await screen.findByLabelText(deHr.employees.detailSheet.carryoverAria)
    const detailSheet = screen.getByTestId('employee-detail-sheet')

    expect(within(detailSheet).getAllByText(remainingChip).length).toBeGreaterThan(0)

    fireEvent.change(carryoverInput, { target: { value: String(HR_TEST_CARRYOVER_4_DAYS) } })
    fireEvent.click((await findLeaveSaveButton()))

    await waitFor(() => {
      expect(patchLeaveBalance).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('employee-detail-sheet').textContent).toContain(daysText(23))
    })

    fireEvent.change(carryoverInput, { target: { value: String(HR_TEST_CARRYOVER_3_DAYS) } })
    fireEvent.click((await findLeaveSaveButton()))

    await waitFor(() => {
      expect(patchLeaveBalance).toHaveBeenCalledTimes(2)
      expect(screen.getByTestId('employee-detail-sheet').textContent).toContain(remainingChip)
    })
    expect(patchLeaveBalance).toHaveBeenLastCalledWith({
      employeeId: employeeFixture.id,
      data: {
        year: employeeFixture.leaveBalanceYear,
        carryoverMinutes: HR_TEST_CARRYOVER_3_MINUTES,
      },
    })
  })

  it('initializes zero carryover as 0 in the employee sheet', async () => {
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [employeeWithoutCarryover],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)

    renderEmployeeTable('OWNER')

    fireEvent.click(screen.getByText(remainingChip))

    expect(await screen.findByLabelText(deHr.employees.detailSheet.carryoverAria)).toHaveValue(0)
  })

  it('sorts the days columns by days, not by minutes, when workdays differ', async () => {
    // 26 days at 400 min = 10400 min; 25 days at 515 min = 12875 min.
    const partTime: Employee = { ...employeeFixture, id: 'employee-p', name: 'Part Timer', annualLeaveMinutes: 26 * 400, remainingLeaveMinutes: 26 * 400, averageWorkdayMinutes: 400 }
    const fullTime: Employee = { ...employeeFixture, id: 'employee-f', name: 'Full Timer', annualLeaveMinutes: 25 * 515, remainingLeaveMinutes: 25 * 515 }
    vi.mocked(useEmployees).mockReturnValue({
      data: { data: [partTime, fullTime], meta: { total: 2, page: 1, limit: 100, totalPages: 1 } },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)

    renderEmployeeTable('DEMO')
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.columns.remainingDays }))

    await waitFor(() => {
      const names = screen.getAllByRole('button', { name: /Timer/ }).map((button) => button.textContent)
      expect(names).toEqual(['Full Timer', 'Part Timer'])
    })
  })

  it('finds an employee by name words in any order', () => {
    renderEmployeeTable('DEMO')
    const search = screen.getByPlaceholderText(deHr.employees.searchPlaceholder)

    fireEvent.change(search, { target: { value: 'Lovelace Ada' } })
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'Ada Nobody' } })
    expect(screen.queryByText('Ada Lovelace')).not.toBeInTheDocument()
  })

  it('does not search leave minutes, sort order or status texts', () => {
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [{ ...employeeWithoutHireDate, sortOrder: 1, annualLeaveMinutes: 1111, remainingLeaveMinutes: 1111 }],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      },
      isLoading: false,
    } as ReturnType<typeof useEmployees>)
    renderEmployeeTable('DEMO')
    const search = screen.getByPlaceholderText(deHr.employees.searchPlaceholder)

    for (const value of ['1', deHr.employees.notSet, deHr.employees.yes]) {
      fireEvent.change(search, { target: { value } })
      expect(screen.queryByText('Grace Hopper')).not.toBeInTheDocument()
    }
  })

  it('AUT-2449: opens the detail of the new employee after creating, without a "Nächste Schritte" box', async () => {
    const createEmployee = vi.fn().mockResolvedValue(employeeFixture)
    vi.mocked(useCreateEmployee).mockReturnValue({
      mutateAsync: createEmployee,
      isPending: false,
    } as unknown as ReturnType<typeof useCreateEmployee>)

    session.role = 'OWNER'
    render(
      <MemoryRouter>
        <EmployeeTable canEditHr createOpen onCreateOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deHr.employees.createDialog.name), { target: { value: 'New Hire' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.createDialog.create }))

    expect(await screen.findByTestId('employee-detail-sheet')).toBeInTheDocument()
    expect(screen.queryByText('Nächste Schritte')).not.toBeInTheDocument()
  })

  it('AUT-2449: WHEN "Mitarbeiter anlegen" is open THEN the dialog has a title and no explanatory subtitle', () => {
    session.role = 'OWNER'
    render(
      <MemoryRouter>
        <EmployeeTable canEditHr createOpen onCreateOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Mitarbeiter anlegen' })).toBeInTheDocument()
    expect(within(dialog).queryByText('Teammitglied der Werkstatt hinzufügen.')).not.toBeInTheDocument()
  })

  it('AUT-2449: shows no setup box when a row is opened from the list', async () => {
    session.role = 'OWNER'
    render(
      <MemoryRouter>
        <EmployeeTable canEditHr createOpen={false} onCreateOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByText(employeeFixture.name))
    expect(await screen.findByTestId('employee-detail-sheet')).toBeInTheDocument()
    expect(screen.queryByText('Nächste Schritte')).not.toBeInTheDocument()
  })

  it('omits annualLeaveMinutes on create when the field is left blank', async () => {
    const createEmployee = vi.fn().mockResolvedValue(employeeFixture)
    vi.mocked(useCreateEmployee).mockReturnValue({
      mutateAsync: createEmployee,
      isPending: false,
    } as unknown as ReturnType<typeof useCreateEmployee>)

    const onCreateOpenChange = vi.fn()
    session.role = 'OWNER'
    render(
      <MemoryRouter>
        <EmployeeTable
          canEditHr
          createOpen
          onCreateOpenChange={onCreateOpenChange}
        />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deHr.employees.createDialog.name), { target: { value: 'New Hire' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.createDialog.create }))

    await waitFor(() => {
      expect(createEmployee).toHaveBeenCalledWith({
        name: 'New Hire',
        role: 'MECHANIC',
        sortOrder: 0,
        isActive: true,
        motherLanguageCode: null,
        hiredOn: null,
      })
    })
    expect(createEmployee.mock.calls[0]?.[0]).not.toHaveProperty('annualLeaveMinutes')
  })

  it('sends leave days (not minutes) when creating an employee and shows no minutes field', async () => {
    const createEmployee = vi.fn().mockResolvedValue(employeeFixture)
    vi.mocked(useCreateEmployee).mockReturnValue({
      mutateAsync: createEmployee,
      isPending: false,
    } as unknown as ReturnType<typeof useCreateEmployee>)

    const onCreateOpenChange = vi.fn()
    session.role = 'OWNER'
    render(
      <MemoryRouter>
        <EmployeeTable
          canEditHr
          createOpen
          onCreateOpenChange={onCreateOpenChange}
        />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Hire' } })
    fireEvent.change(screen.getByLabelText(deHr.employees.createDialog.leaveDays), { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.createDialog.create }))

    await waitFor(() => {
      expect(createEmployee).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'New Hire',
          annualLeaveDays: 25,
        }),
      )
    })
    expect(createEmployee.mock.calls[0][0]).not.toHaveProperty('annualLeaveMinutes')
    expect(screen.queryByLabelText('Urlaub (Min.)')).not.toBeInTheDocument()
  })

  it('converts allowance days to minutes from the employee sheet', async () => {
    renderEmployeeTable('OWNER')

    fireEvent.click(screen.getByText(remainingChip))
    fireEvent.change(await screen.findByLabelText(deHr.employees.detailSheet.allowanceDays), {
      target: { value: '30' },
    })
    fireEvent.click((await findLeaveSaveButton()))

    await waitFor(() => {
      expect(updateEmployee).toHaveBeenCalledWith({
        id: employeeFixture.id,
        data: { annualLeaveMinutes: 30 * HR_TEST_AVG_WORKDAY_MINUTES },
      })
    })
  })
})
