import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

import type { Employee } from '@/api/employees'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeTable } from './EmployeeTable'

registerGermanUiForTests()

const WIEN = { id: 'site-wien', code: 'W', name: 'Wien', legalEntityId: 'le-1' }
const GRAZ = { id: 'site-graz', code: 'G', name: 'Graz', legalEntityId: 'le-1' }

const state = vi.hoisted(() => ({
  role: 'OWNER' as FixtureRole,
  sites: [] as { id: string; name: string }[],
  employees: [] as unknown[],
  create: vi.fn(),
  schedule: {} as { data?: unknown; error?: { status: number } },
}))

vi.mock('@/api/employees', () => {
  const mutation = () => ({ mutateAsync: vi.fn(), isPending: false })
  return {
    useEmployees: () => ({
      data: { data: state.employees, meta: { total: state.employees.length, page: 1, limit: 100, totalPages: 1 } },
      isLoading: false,
    }),
    useCreateEmployee: () => ({ mutateAsync: state.create, isPending: false }),
    useUpdateEmployee: mutation,
    useDeleteEmployee: mutation,
    useEmployeeOpenOrders: () => ({ data: { count: 0, orders: [] } }),
  }
})
vi.mock('@/api/sites', () => ({
  useSiteDirectory: () => ({ data: state.sites }),
  useMySites: () => ({ data: state.sites }),
}))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeSiteId: 'site-wien' } }),
}))
vi.mock('@/api/tenant-members', () => ({ useTenantMembers: () => ({ data: { data: [] } }) }))
vi.mock('@/api/hr', () => ({
  usePatchLeaveBalance: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useEmployeeWorkSchedule: () => state.schedule,
}))
vi.mock('@/components/hr/WorkScheduleEditor', () => ({ WorkScheduleEditor: () => null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role) }))
vi.mock('@/api/search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/search')>()),
  fetchSearchGroups: async function* () {},
}))

const employee = (id: string, name: string, site: { id: string; name: string } | null) =>
  ({
    id,
    name,
    role: 'MECHANIC',
    isActive: true,
    sortOrder: 0,
    userId: null,
    hiredOn: null,
    homeSiteId: site?.id ?? null,
    homeSiteName: site?.name ?? null,
    annualLeaveMinutes: 0,
    carryoverMinutes: 0,
    leaveBalanceYear: 2026,
    remainingLeaveMinutes: 0,
    averageWorkdayMinutes: 480,
  }) as unknown as Employee

function renderTable({ url = '/hr/employees', createOpen = false } = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <EmployeeTable canEditHr createOpen={createOpen} onCreateOpenChange={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const table = () => within(screen.getByRole('table'))

async function createNamed(name: string) {
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('Name'), { target: { value: name } })
  fireEvent.click(dialog.getByRole('button', { name: 'Anlegen' }))
  await waitFor(() => expect(state.create).toHaveBeenCalled())
  return state.create.mock.calls[0][0] as Record<string, unknown>
}

beforeEach(() => {
  state.role = 'OWNER'
  state.sites = [GRAZ, WIEN]
  state.employees = [employee('e1', 'Gustav Grazer', GRAZ), employee('e2', 'Wilma Wiener', WIEN), employee('e3', 'Olga Ohne', null)]
  state.create = vi.fn().mockResolvedValue(employee('e4', 'Neu', GRAZ))
  state.schedule = {}
})

afterEach(cleanup)

describe('EmployeeTable home site (AUT-3063)', () => {
  it('shows the Standort column and filter for two sites', () => {
    renderTable()

    expect(table().getByRole('columnheader', { name: /Standort/ })).toBeInTheDocument()
    expect(table().getByText('Graz')).toBeInTheDocument()
    expect(table().getByText('Wien')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Standort' })).toHaveTextContent('Alle Standorte')
  })

  it('filters to Graz and keeps someone without a home site', () => {
    renderTable({ url: '/hr/employees?filter_site=site-graz' })

    expect(screen.getByRole('combobox', { name: 'Standort' })).toHaveTextContent('Graz')
    expect(table().getByText('Gustav Grazer')).toBeInTheDocument()
    expect(table().getByText('Olga Ohne')).toBeInTheDocument()
    expect(table().queryByText('Wilma Wiener')).not.toBeInTheDocument()
  })

  it('prefills the active site in the create dialog and sends it', async () => {
    renderTable({ createOpen: true })

    expect(within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Standort' })).toHaveTextContent('Wien')
    expect(await createNamed('Neu')).toMatchObject({ siteId: 'site-wien' })
  })

  it('shows nothing about sites in a company with one site', async () => {
    state.sites = [WIEN]
    renderTable({ createOpen: true })

    expect(screen.queryByText('Standort')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Standort' })).not.toBeInTheDocument()
    expect(await createNamed('Neu')).not.toHaveProperty('siteId')
  })

  it.each([
    [404, true],
    [500, false],
  ])('treats a schedule answer %i as staff of another site: %s (AUT-4932)', async (status, otherSite) => {
    state.schedule = { error: { status } }
    renderTable({ url: '/hr/employees?employee=e1' })

    expect(await screen.findByTestId('employee-detail-sheet')).toBeInTheDocument()
    expect(screen.queryAllByTestId('employee-other-site')).toHaveLength(otherSite ? 1 : 0)
  })

  it('gives the colleague view no Standort column or filter', () => {
    state.role = 'SALES'
    renderTable()

    expect(screen.queryByText('Standort')).not.toBeInTheDocument()
  })
})
