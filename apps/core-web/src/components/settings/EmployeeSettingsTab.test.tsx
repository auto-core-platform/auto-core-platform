import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { useEmployees } from '@/api/employees'
import { accessForRole } from '@/access/test-access'
import deHr from '../../../../../locales/de/hr.json'
import deSettings from '../../../../../locales/de/settings.json'
import { EmployeeSettingsTab } from './EmployeeSettingsTab'

vi.mock('@/api/employees', () => ({
  useEmployees: vi.fn(() => ({
    data: {
      data: [],
      meta: { total: 0, page: 1, limit: 100, totalPages: 1 },
    },
    isLoading: false,
  })),
  useCreateEmployee: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateEmployee: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteEmployee: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('@/api/tenant-members', () => ({
  useTenantMembers: () => ({ data: undefined, isLoading: false, isError: false }),
}))

vi.mock('@/api/hr', () => ({
  usePatchLeaveBalance: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useEmployeeWorkSchedule: () => ({
    data: { current: null, history: [] },
    isLoading: false,
    error: null,
  }),
}))

vi.mock('@/access/use-access', () => ({
  useAccess: vi.fn(() => accessForRole('ADMIN')),
}))

describe('EmployeeSettingsTab', () => {
  it.each(['SALES', 'ADMIN'] as const)('%s (employee.create) sees the create action', async (role) => {
    const { useAccess } = await import('@/access/use-access')
    vi.mocked(useAccess).mockReturnValue(accessForRole(role))
    render(
      <MemoryRouter>
        <EmployeeSettingsTab />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: deSettings.employees.createButton })).toBeInTheDocument()
  })

  it.each(['DEMO', 'ACCOUNTING'] as const)('%s (no employee.create) sees no create action', async (role) => {
    const { useAccess } = await import('@/access/use-access')
    vi.mocked(useAccess).mockReturnValue(accessForRole(role))
    render(
      <MemoryRouter>
        <EmployeeSettingsTab />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: deSettings.employees.createButton })).not.toBeInTheDocument()
  })

  it('keeps the create action and renders no heading of its own (AUT-1165)', async () => {
    const { useAccess } = await import('@/access/use-access')
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    render(
      <MemoryRouter>
        <EmployeeSettingsTab />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('heading', { name: deSettings.tabs.employees })).not.toBeInTheDocument()
    expect(screen.queryByText('Werkstattpersonal für Zuweisungen verwalten.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.employees.createButton })).toBeInTheDocument()
    expect(screen.getByTestId('employee-table')).toBeInTheDocument()
    expect(screen.getByText(deHr.employees.columns.remainingDays)).toBeInTheDocument()
    expect(vi.mocked(useEmployees)).toHaveBeenCalledWith({
      includeInactive: false,
      role: undefined,
      limit: 100,
      fetchAll: true,
    })
  })
})
