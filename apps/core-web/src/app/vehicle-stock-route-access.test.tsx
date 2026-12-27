import * as React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RequirePermission } from '@/access/RequirePermission'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import type { PermissionId } from '@/access/permission-ids.generated'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, request: vi.fn() }))

vi.mock('@/access/use-access', () => ({
  useRetryAccess: () => vi.fn(),
  useAccess: () => mocks.access,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function PageStub({ path }: { path: string }) {
  React.useEffect(() => {
    mocks.request(path)
  }, [path])
  return <p>page</p>
}

const ROUTES: ReadonlyArray<[string, PermissionId]> = [
  ['/api/vehicle-stock', 'vehicle_stock.read'],
  ['/api/vehicle-stock/reports/stock-age', 'vehicle_stock.report.read'],
  ['/api/vehicle-stock/gewaehrleistung-due', 'vehicle_stock.gewaehrleistung.read'],
  ['/vehicle-stock/purchases/new', 'vehicle_purchase.create'],
  ['/vehicle-stock/sales/new', 'vehicle_sale.create'],
  ['/vehicle-stock/:id/listing', 'vehicle_stock.listing.read'],
]

describe('vehicle stock routes (AUT-1776, AUT-2355)', () => {
  // AUT-3609: accounting opens the reports, nothing else of the vehicle stock.
  const REPORTS = 'vehicle_stock.report.read'

  it.each(ROUTES.filter(([, permission]) => permission !== REPORTS))('never requests %s for ACCOUNTING', (path, permission) => {
    mocks.request.mockClear()
    mocks.access = accessForRole('ACCOUNTING')
    render(
      <RequirePermission anyOf={[permission]}>
        <PageStub path={path} />
      </RequirePermission>,
    )
    expect(screen.queryByText('page')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it.each(ROUTES.filter(([, permission]) => permission === REPORTS))('requests %s for ACCOUNTING', (path, permission) => {
    mocks.request.mockClear()
    mocks.access = accessForRole('ACCOUNTING')
    render(
      <RequirePermission anyOf={[permission]}>
        <PageStub path={path} />
      </RequirePermission>,
    )
    expect(mocks.request).toHaveBeenCalledWith(path)
  })

  it.each(ROUTES)('still requests %s for SALES', (path, permission) => {
    mocks.request.mockClear()
    mocks.access = accessForRole('SALES')
    render(
      <RequirePermission anyOf={[permission]}>
        <PageStub path={path} />
      </RequirePermission>,
    )
    expect(screen.getByText('page')).toBeInTheDocument()
    expect(mocks.request).toHaveBeenCalledWith(path)
  })
})
