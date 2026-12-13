import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { IntakeDashboard } from './IntakeDashboard'

const vehicle = (id: string, plate: string) => ({
  id, year: 2020, make: 'Skoda', model: 'Octavia', vin: `VIN-${id}`, plate,
  customer: { id: 'c1', first_name: 'Anna', last_name: 'Muster' },
})

const mocks = vi.hoisted(() => ({ role: 'SALES' as string, vehicles: [] as unknown[], dialog: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('./use-intake-dashboard-prefill', () => ({ useIntakeDashboardPrefill: () => undefined }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSearch: () => ({ isLoading: false, data: { data: { vehicles: mocks.vehicles, customers: [] } } }),
}))
vi.mock('./IntakeTodayList', () => ({ IntakeTodayList: () => null }))
vi.mock('./IntakeDashboardDialog', () => ({
  IntakeDashboardDialog: (props: { selectedVehicle: unknown }) => {
    mocks.dialog(props.selectedVehicle)
    return null
  },
}))

const lastSelected = () => mocks.dialog.mock.calls.at(-1)?.[0]

describe('IntakeDashboard keyboard flow (AUT-1965)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
    mocks.vehicles = []
    mocks.dialog.mockClear()
  })

  it('focuses the search field on open', () => {
    render(<IntakeDashboard />)
    expect(screen.getByRole('textbox')).toHaveFocus()
  })

  it('Enter with exactly one vehicle hit opens Service starten', () => {
    mocks.vehicles = [vehicle('v1', 'W-12345AB')]
    render(<IntakeDashboard />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(lastSelected()).toMatchObject({ id: 'v1', customerId: 'c1' })
  })

  it('ArrowDown/ArrowUp pick among several hits and Enter starts the picked one', () => {
    mocks.vehicles = [vehicle('v1', 'W-1'), vehicle('v2', 'W-2')]
    render(<IntakeDashboard />)
    const input = screen.getByRole('textbox')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(lastSelected()).toBeNull()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(document.querySelector('[aria-current="true"]')).toHaveTextContent('W-2')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(lastSelected()).toMatchObject({ id: 'v2' })
  })

  it('Enter without hits does nothing', () => {
    render(<IntakeDashboard />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(lastSelected()).toBeNull()
  })

  it('Enter does not start a service without the create permission', () => {
    mocks.role = 'ACCOUNTING'
    mocks.vehicles = [vehicle('v1', 'W-1')]
    render(<IntakeDashboard />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(lastSelected()).toBeNull()
  })
})
