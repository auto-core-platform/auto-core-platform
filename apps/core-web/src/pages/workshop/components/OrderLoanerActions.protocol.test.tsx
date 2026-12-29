import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder } from '@/api/types'
import { createMockWorkshopOrder } from '../../../../e2e/utils/mock-factories'
import { OrderLoanerActions } from './OrderLoanerActions'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole('ADMIN') }))

const order = (status: string) =>
  ({
    ...createMockWorkshopOrder({ id: 'order-1' }),
    loanerBooking: {
      id: 'booking-1',
      status,
      plannedFrom: new Date().toISOString(),
      plannedTo: new Date().toISOString(),
      loanerVehicleId: 'loaner-1',
      displayName: 'Polo Ersatz',
      vehicleMake: null,
      vehicleModel: null,
      vehiclePlate: null,
    },
  }) as unknown as WorkshopOrder

const view = (status: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <OrderLoanerActions order={order(status)} customerName='Erika Muster' />
      </MemoryRouter>
    </QueryClientProvider>,
  )

describe('OrderLoanerActions protocol button (AUT-3992)', () => {
  it('links to the protocol once the loaner is handed over', () => {
    view('HANDED_OVER')
    expect(screen.getByRole('link', { name: 'loanerProtocol.open' })).toHaveAttribute(
      'href',
      '/workshop/loaner-bookings/booking-1/print',
    )
  })

  it('has no protocol link before the hand-over', () => {
    view('RESERVED')
    expect(screen.queryByRole('link', { name: 'loanerProtocol.open' })).toBeNull()
  })
})
