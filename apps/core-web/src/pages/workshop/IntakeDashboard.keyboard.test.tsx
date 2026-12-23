import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { IntakeDashboard } from './IntakeDashboard'
import { resolveKeyAction } from './use-intake-search-keys'
import type { WorkshopSearchResponse } from '@/api/types'

type V = WorkshopSearchResponse['data']['vehicles'][number]

const owner = { id: 'c1', first_name: 'Anna', last_name: 'Muster' }
const v = (id: string, extra: Partial<V> = {}): V =>
  ({ id, year: 2020, make: 'Skoda', model: 'Octavia', vin: `VIN-${id}`, plate: `W-${id}`, customer: owner, ...extra }) as V
const order = (status: string) => ({ id: 'wo-1', order_number: 'WO-1', status, scheduled_start_at: null, updated_at: '2026-12-10T06:12:00.000Z' }) as V['active_order']

describe('resolveKeyAction (AUT-1965)', () => {
  const two = [v('a'), v('b')]
  it.each([
    ['no hits', 'Enter', [], null, true, null],
    ['one hit', 'Enter', [v('a')], null, true, { service: 'a' }],
    ['several hits without pick', 'Enter', two, null, true, null],
    ['several hits with pick', 'Enter', two, 'b', true, { service: 'b' }],
    ['ArrowDown from no pick', 'ArrowDown', two, null, true, { pick: 'a' }],
    ['ArrowUp from no pick', 'ArrowUp', two, null, true, { pick: 'b' }],
    ['ArrowDown wraps', 'ArrowDown', two, 'b', true, { pick: 'a' }],
    ['ArrowUp wraps', 'ArrowUp', two, 'a', true, { pick: 'b' }],
    ['other key', 'x', two, 'a', true, null],
    ['live order', 'Enter', [v('a', { active_order: order('INTAKE') })], null, true, null],
    ['scheduled order', 'Enter', [v('a', { active_order: order('SCHEDULED') })], null, true, { service: 'a' }],
    ['no owner', 'Enter', [v('a', { customer: null })], null, true, null],
    ['no create permission', 'Enter', [v('a')], null, false, null],
  ] as const)('%s', (_name, key, vehicles, activeId, canCreate, expected) => {
    const action = resolveKeyAction(key, [...vehicles], activeId, canCreate)
    if (!expected) expect(action).toBeNull()
    else if ('pick' in expected) expect(action).toEqual({ pick: expected.pick })
    else expect(action).toMatchObject({ service: { id: expected.service, customerId: 'c1' } })
  })
})

const mocks = vi.hoisted(() => ({ dialog: vi.fn() }))
vi.mock('@/components/customers/use-overdue-customers', () => ({ useOverdueCustomers: () => new Set<string>() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ACCOUNTING') }))
vi.mock('@tanstack/react-query', async (importOriginal) => ({ ...(await importOriginal<typeof import('@tanstack/react-query')>()), useQueryClient: () => ({ invalidateQueries: vi.fn() }) }))
vi.mock('@/api/vehicles', () => ({ useUpdateVehicle: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('./use-intake-dashboard-prefill', () => ({ useIntakeDashboardPrefill: () => ({ ownerlessVehicle: null }) }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSearch: () => ({ isLoading: false, data: { data: { vehicles: [v('a')], customers: [] } } }),
}))
vi.mock('./IntakeTodayList', () => ({ IntakeTodayList: () => null }))
vi.mock('./IntakeDashboardDialog', () => ({
  IntakeDashboardDialog: (props: { selectedVehicle: unknown }) => {
    mocks.dialog(props.selectedVehicle)
    return null
  },
}))

describe('IntakeDashboard keyboard role gate (AUT-1965)', () => {
  it('Enter does not start a service without the create permission', () => {
    render(<IntakeDashboard />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(mocks.dialog.mock.calls.at(-1)?.[0]).toBeNull()
  })
})
