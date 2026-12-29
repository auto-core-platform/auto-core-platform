import { cleanup, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { chooseFromMoreMenu, openMoreMenu } from '@/test/more-menu'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import deCommon from '../../../../../../locales/de/common.json'
import { WorkshopOrderHeader } from './WorkshopOrderHeader'

const auth = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('./OrderStatusMenu', () => ({ OrderStatusMenu: () => null }))

registerGermanUiForTests()

const MORE = deCommon.peek.moreActions
const RECEIVE = 'Ware ohne Bestellung'

function Where() {
  const { pathname, search } = useLocation()
  return <output data-testid="where">{pathname + search}</output>
}

function renderHeader(order: Partial<WorkshopOrder> = {}) {
  const full = {
    id: 'ws-1',
    order_number: 'WO-2026-0001',
    status: 'IN_PROGRESS',
    customer: null,
    vehicle: { id: 'v1', make: 'BMW', model: 'i3', year: 2020, plate: 'W-TEST 1', fuel_type: 'ELECTRIC', vehicle_type: 'CAR' },
    ...order,
  } as unknown as WorkshopOrder
  return renderWithQueryClient(
    <MemoryRouter initialEntries={['/workshop/orders/ws-1']}>
      <WorkshopOrderHeader order={full} checkInHref={null} onRequestCancel={vi.fn()} onRequestAbort={vi.fn()} onRequestIntakeUndo={vi.fn()} onRequestReopenCancelled={vi.fn()} />
      <Where />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  auth.role = 'ADMIN'
})
afterEach(cleanup)

describe('WorkshopOrderHeader', () => {
  it('names the order and marks an electric vehicle (AUT-3639)', () => {
    renderHeader()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('WO-2026-0001')
    expect(screen.getByTestId('vehicle-kind-badges')).toHaveTextContent(deCommon.powertrain.electric)
  })

  it('opens goods without an order with the open job preset (AUT-4595)', async () => {
    renderHeader()
    await chooseFromMoreMenu(MORE, RECEIVE)
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/purchase-orders/without-order?workshopOrderId=ws-1'),
    )
  })

  it.each([
    ['a billed job', 'ADMIN', 'INVOICED'],
    ['a mechanic, who may not order', 'TECH', 'IN_PROGRESS'],
  ] as const)('does not offer it for %s', (_case, role, status) => {
    auth.role = role
    renderHeader({ status })
    if (screen.queryByRole('button', { name: MORE })) openMoreMenu(MORE)
    expect(screen.queryByRole('menuitem', { name: RECEIVE })).not.toBeInTheDocument()
  })
})
