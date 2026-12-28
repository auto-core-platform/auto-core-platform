import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import type { BoardOrder } from '@/api/workshop'
import { changeUiLanguage } from '@/lib/i18n'
import { WorkshopOrderCardOverlay } from './WorkshopOrderCard'

function renderCard(priority: BoardOrder['priority']) {
  const order = {
    id: 'wo-1',
    orderNumber: 'WO-1',
    status: 'INTAKE',
    priority,
    vehicle: { id: 'v', make: 'Skoda', model: 'Octavia', year: 2020, plate: null },
    customer: null,
    tasks: [],
  } as unknown as BoardOrder
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <WorkshopOrderCardOverlay order={order} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('board card priority (AUT-3740)', () => {
  afterEach(() => changeUiLanguage('de'))

  it.each([
    ['de', 'URGENT', 'Dringend'],
    ['de', 'HIGH', 'Hoch'],
    ['en', 'URGENT', 'Urgent'],
    ['en', 'HIGH', 'High'],
  ] as const)('%s: shows %s as text', async (language, priority, label) => {
    await changeUiLanguage(language)
    renderCard(priority)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it.each(['NORMAL', null] as const)('shows no mark for %s', (priority) => {
    renderCard(priority)
    expect(screen.queryByText(/Dringend|Hoch/)).toBeNull()
  })
})
