import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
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
      <MemoryRouter>
        <OrderFactsBar order={full} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('OrderFactsBar', () => {
  it('shows only the facts the order has: in the workshop since, pickup promised, loaner car', () => {
    renderBar(
      {
        pickup_promised_at: '2026-12-16T15:30:00.000Z',
        loanerBooking: {
          id: 'lb1',
          status: 'HANDED_OVER',
          plannedFrom: '2026-12-15T08:00:00.000Z',
          plannedTo: '2026-12-16T17:00:00.000Z',
          loanerVehicleId: 'lv1',
          displayName: 'VW Polo',
          vehiclePlate: 'W-ERS 12',
        } as WorkshopOrder['loanerBooking'],
      },
      { status: 'COMPLETED', completed_at: '2026-12-16T07:45:00.000Z' },
    )
    expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual(['Im Haus seit', 'Abholung zugesagt', 'Ersatzwagen'])
    const loaner = screen.getByTestId('order-loaner-fact')
    expect(loaner).toHaveTextContent('VW Polo · W-ERS 12 · bis')
    expect(screen.getByRole('link', { name: /VW Polo · W-ERS 12 · bis/ })).toHaveAttribute('href', '/workshop/loaner-vehicles?vehicle=lv1')
    expect(screen.getByTestId('order-pickup-meta')).toHaveTextContent('Abholung zugesagt')
    expect(screen.getByTestId('order-in-house-since')).toHaveTextContent(/2026/)
  })

  it('shows the number of the old system on an imported order', () => {
    renderBar({ legacy_ids: [{ source_system: 'synthetic-import', external_id: 'OLD-W01' }] })
    expect(screen.getByTestId('order-legacy-number')).toHaveTextContent('Alte Auftragsnr.OLD-W01')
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
