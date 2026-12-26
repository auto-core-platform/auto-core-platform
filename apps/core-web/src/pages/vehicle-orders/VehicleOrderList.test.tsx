import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import VehicleOrderList from './VehicleOrderList'

const mocks = vi.hoisted(() => ({ role: 'ADMIN' as string, result: {} as object, list: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('react-i18next', () => {
  const t = (key: string) => key
  const value = { t, i18n: { language: 'de' } }
  return { useTranslation: () => value }
})
vi.mock('@/lib/i18n', async (original) => ({
  ...(await original<typeof import('@/lib/i18n')>()),
  ensureNamespaceLoaded: vi.fn(),
}))
vi.mock('@/api/vehicle-orders', () => ({
  useVehicleOrders: (params: object) => {
    mocks.list(params)
    return { isLoading: false, isFetching: false, isError: false, refetch: vi.fn(), ...mocks.result }
  },
  vehicleOrderDetailQueryOptions: (id: string) => ({ queryKey: [id], queryFn: async () => null }),
}))

const row = {
  id: 'o-1',
  order_number: 'VO-2026-0001',
  status: 'ORDERED',
  make: 'VW',
  model: 'Golf',
  variant: null,
  vendor_name: 'Autohaus Nord',
  supplier_order_number: 'NS-1',
  promised_date: '2026-03-02',
  expected_date: null,
  overdue: ['PROMISED'],
  at_risk: true,
}

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/vehicle-stock/orders']}>
        <VehicleOrderList />
      </MemoryRouter>
    </QueryClientProvider>,
  )

beforeEach(() => {
  mocks.role = 'ADMIN'
  mocks.list.mockReset()
  mocks.result = { data: { data: [row], meta: { total: 1 } } }
})
afterEach(cleanup)

describe('VehicleOrderList (AUT-4544)', () => {
  it('WHEN an order belongs to a customer THEN the row names them and the filter asks only for customer orders', () => {
    mocks.result = { data: { data: [{ ...row, customer_name: 'Erika Muster' }], meta: { total: 1 } } }
    open()
    expect(screen.getAllByText('Erika Muster').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByTestId('vehicle-order-for-customer'))
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'customer' }))
    fireEvent.click(screen.getByTestId('vehicle-order-for-customer'))
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: undefined }))
  })

  it('WHEN orders are listed THEN each shows customer, supplier, dates and its warnings', () => {
    open()
    expect(screen.getByRole('link', { name: 'VO-2026-0001' })).toHaveAttribute('href', '/vehicle-stock/orders/o-1')
    for (const value of ['VW Golf', 'orders.forStock', 'Autohaus Nord', 'NS-1', 'orders.noDate']) {
      expect(screen.getAllByText(value).length).toBeGreaterThan(0)
    }
    expect(screen.getByText('orders.overdue.PROMISED')).toBeInTheDocument()
    expect(screen.getByText('orders.atRisk')).toBeInTheDocument()
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'open', page: 1, limit: 25 }))
  })

  it('WHEN "overdue" or "this month" is chosen THEN the list asks for that view', () => {
    open()
    fireEvent.click(screen.getByTestId('vehicle-order-view-overdue'))
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'overdue' }))
    fireEvent.click(screen.getByTestId('vehicle-order-view-arrives_this_month'))
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'arrives_this_month' }))
  })

  it('WHEN there are no orders THEN the list says so', () => {
    mocks.result = { data: { data: [], meta: { total: 0 } } }
    open()
    expect(screen.getAllByText('orders.empty').length).toBeGreaterThan(0)
  })

  it('WHEN loading fails THEN no empty state is claimed', () => {
    mocks.result = { isError: true, data: undefined }
    open()
    expect(screen.queryByText('orders.empty')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it.each([
    ['ADMIN', true],
    ['ACCOUNTING', false],
  ] as const)('WHEN the role is %s THEN "new order" offered is %s', (role, offered) => {
    mocks.role = role
    open()
    expect(screen.queryByRole('button', { name: 'orders.create' }) !== null).toBe(offered)
  })
})
