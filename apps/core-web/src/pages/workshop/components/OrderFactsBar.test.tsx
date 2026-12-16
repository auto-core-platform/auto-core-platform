import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import { workshopCheckInKeys } from '@/api/workshop-check-in'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderFactsBar } from './OrderHeader'

registerGermanUiForTests()
afterEach(cleanup)

function renderBar(order: Partial<WorkshopOrder>, checkIn?: Record<string, unknown>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (checkIn) client.setQueryData(workshopCheckInKeys.record('o1'), checkIn)
  const full = { id: 'o1', status: 'IN_PROGRESS', ...order } as WorkshopOrder
  return render(
    <QueryClientProvider client={client}>
      <OrderFactsBar order={full} />
    </QueryClientProvider>,
  )
}

describe('OrderFactsBar', () => {
  it('shows only the facts the order has: in the workshop since, pickup promised, loaner car', () => {
    renderBar(
      {
        pickup_promised_at: '2026-12-16T15:30:00.000Z',
        loanerBooking: { displayName: 'VW Polo', vehiclePlate: 'W-ERS 12' } as WorkshopOrder['loanerBooking'],
      },
      { status: 'COMPLETED', completed_at: '2026-12-16T07:45:00.000Z' },
    )
    expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual(['Im Haus seit', 'Abholung zugesagt', 'Ersatzwagen'])
    expect(screen.getByTestId('order-loaner-fact')).toHaveTextContent('VW Polo · W-ERS 12')
    expect(screen.getByTestId('order-pickup-meta')).toHaveTextContent('Abholung zugesagt')
    expect(screen.getByTestId('order-in-house-since')).toHaveTextContent(/2026/)
  })

  it('renders nothing without any fact, also while the check-in is not completed', () => {
    renderBar({}, { status: 'DRAFT', completed_at: null })
    expect(screen.queryByTestId('document-facts')).not.toBeInTheDocument()
  })

  it('omits the in-house fact for a draft check-in but keeps the other facts', () => {
    renderBar({ pickup_promised_at: '2026-12-16T15:30:00.000Z' }, { status: 'DRAFT', completed_at: null })
    expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual(['Abholung zugesagt'])
  })
})
