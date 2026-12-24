import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { BoardCompletedOrder, BoardOrder } from '@/api/workshop'
import { PlannerSearchResultList } from '@/components/workshop/planner/PlannerSearchResultList'
import { PlannerSelectedVehicle } from '@/components/workshop/planner/PlannerSelectedVehicle'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { WorkshopBoardCompletedSection } from '@/pages/workshop/WorkshopBoardCompletedSection'
import { WorkshopOrderCardOverlay } from './WorkshopOrderCard'

/** AUT-2333: a vehicle without make/model/year leaves no empty label between separators. */
const incomplete = { id: 'v-1', make: '', model: '', year: 0, plate: 'W-777 EN' }

function expectNoStraySeparator(text: string | null | undefined) {
  const value = (text ?? '').trim()
  expect(value).not.toMatch(/^·/)
  expect(value).not.toMatch(/·$/)
  expect(value).not.toMatch(/·\s*·/)
}

function wrap(ui: React.ReactElement) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('vehicle label separators with an incomplete vehicle (AUT-2333)', () => {
  it('order card on the board', () => {
    const order = { id: 'wo-1', orderNumber: 'WO-1', status: 'INTAKE', vehicle: incomplete, customer: null, tasks: [] } as unknown as BoardOrder
    const { container } = render(wrap(<WorkshopOrderCardOverlay order={order} />))
    const line = screen.getByText('W-777 EN', { exact: false })
    expectNoStraySeparator(line.closest('p')?.textContent)
    expect(container.textContent).not.toMatch(/·\s*·/)
  })

  it('completed board card', () => {
    const order = {
      id: 'wo-2',
      orderNumber: 'WO-2',
      completedAt: null,
      status: 'COMPLETED',
      invoiceState: 'NONE',
      vehicle: incomplete,
      customer: { type: 'PRIVATE', firstName: 'Erika', lastName: 'Neumann' },
    } as unknown as BoardCompletedOrder
    render(wrap(<WorkshopBoardCompletedSection orders={[order]} />))
    const card = screen.getByTestId('board-completed-card-wo-2')
    expect(card).toHaveTextContent('W-777 EN')
    expect(card).toHaveTextContent('WO-2 · Erika Neumann')
    for (const p of card.querySelectorAll('p')) expectNoStraySeparator(p.textContent)
  })

  it('planner selected vehicle and search rows', () => {
    const vehicle = { ...incomplete, customer: null } as unknown as PlannerSearchVehicle
    render(wrap(<PlannerSelectedVehicle vehicle={vehicle} />))
    expectNoStraySeparator(screen.getByTestId('planner-selected-vehicle').querySelector('span')?.parentElement?.firstChild?.textContent)
    expect(screen.getByTestId('planner-selected-vehicle').textContent).not.toContain(' · W-777')
    const results = { customers: [], vehicles: [vehicle] } as unknown as Parameters<typeof PlannerSearchResultList>[0]['results']
    render(wrap(<PlannerSearchResultList results={results} selectedId={undefined} onSelect={() => undefined} />))
    const row = screen.getAllByRole('button').find((b) => b.textContent?.includes('W-777 EN'))
    expectNoStraySeparator(row?.textContent)
  })
})
