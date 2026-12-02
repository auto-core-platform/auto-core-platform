import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { registerGermanUiForTests } from '@/test/german-ui'
import { RoutePendingFallback } from './RoutePendingFallback'

registerGermanUiForTests()

afterEach(cleanup)

describe('RoutePendingFallback', () => {
  it.each([
    APP_ROUTE_PATHS.workshopOrders,
    APP_ROUTE_PATHS.vehicles,
    APP_ROUTE_PATHS.workshopEstimates,
    APP_ROUTE_PATHS.tyreStorage,
    APP_ROUTE_PATHS.purchaseOrders,
    APP_ROUTE_PATHS.salesInvoices,
    APP_ROUTE_PATHS.customers,
    APP_ROUTE_PATHS.inventory,
  ])('renders an immediate table skeleton for %s without PageLoader', (pathname) => {
    const { container } = render(<RoutePendingFallback pathname={pathname} />)

    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelectorAll('tbody tr')).toHaveLength(5)
    expect(screen.queryByText('ACP')).not.toBeInTheDocument()
  })

  it('renders an immediate planner skeleton for /workshop/planner without PageLoader', () => {
    const { container } = render(<RoutePendingFallback pathname={APP_ROUTE_PATHS.workshopPlanner} />)

    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(screen.queryByText('ACP')).not.toBeInTheDocument()
  })

  it('renders an immediate board skeleton for /workshop/board without PageLoader', () => {
    const { container } = render(<RoutePendingFallback pathname={APP_ROUTE_PATHS.workshopBoard} />)

    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(screen.queryByText('ACP')).not.toBeInTheDocument()
  })

  it.each([
    '/sales/invoices/inv-1',
    '/workshop/tyre-storage/set-1',
    '/sales-orders/so-1',
    '/workshop/orders/wo-1',
    '/customers/cust-1',
    '/vehicles/veh-1',
    '/purchase-orders/po-1',
    '/purchase-bills/pb-1',
    '/finance/credit-notes/cn-1',
    '/vendors/ven-1',
    '/stock-transfers/st-1',
    '/vehicle-stock/vs-1',
  ])('renders an immediate detail skeleton for %s without PageLoader', (pathname) => {
    const { container } = render(<RoutePendingFallback pathname={pathname} />)

    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(screen.queryByText('ACP')).not.toBeInTheDocument()
  })

  it('falls back to PageLoader for non-main-list routes', () => {
    render(<RoutePendingFallback pathname={APP_ROUTE_PATHS.dashboard} />)

    expect(screen.getByText('ACP')).toBeInTheDocument()
  })
})
