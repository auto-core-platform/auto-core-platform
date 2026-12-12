import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { deVehicles } from '@/test/de-vehicles'
import type { VehicleDetailResponse } from './vehicle-detail-model'
import { VehicleOrderTabs } from './VehicleOrderTabs'

const originalInnerWidth = window.innerWidth

afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalInnerWidth })
})

// AUT-1118 closed fixture: WO-2026-0074, created 30.11.2026, scheduled 01.12.2026 08:00 Vienna.
const vehicle = {
  id: 'vehicle-1',
  workshop_orders: [
    {
      id: 'wo-74',
      order_number: 'WO-2026-0074',
      status: 'SCHEDULED',
      createdAt: '2026-11-30T09:00:00.000Z',
      scheduled_start_at: '2026-12-01T07:00:00.000Z',
      tasks: [],
    },
  ],
  sales_orders: [],
  invoices: [],
} as unknown as VehicleDetailResponse

describe('VehicleOrderTabs mobile cards', () => {
  it('shows the appointment date in the active-orders card subtitle at 375 px', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
    render(
      <MemoryRouter>
        <VehicleOrderTabs vehicle={vehicle} />
      </MemoryRouter>,
    )

    expect(screen.getByText(`${deVehicles.detail.orderTypes.service} · 01.12.2026`)).toBeInTheDocument()
  })
})

describe('VehicleOrderTabs order links', () => {
  const renderTabs = (width: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    render(
      <MemoryRouter>
        <VehicleOrderTabs vehicle={vehicle} />
      </MemoryRouter>,
    )
  }

  it('renders the order number as a real focusable link on desktop', () => {
    renderTabs(1280)
    const link = screen.getByRole('link', { name: /WO-2026-0074/ })
    expect(link).toHaveAttribute('href', '/workshop/orders/wo-74')
    expect(screen.queryByRole('button', { name: /WO-2026-0074/ })).not.toBeInTheDocument()
    expect(link.tabIndex).toBe(0)
  })

  it('renders the order number as a real link in the 375 px card list', () => {
    renderTabs(375)
    expect(screen.getByRole('link', { name: /WO-2026-0074/ })).toHaveAttribute('href', '/workshop/orders/wo-74')
  })
})
