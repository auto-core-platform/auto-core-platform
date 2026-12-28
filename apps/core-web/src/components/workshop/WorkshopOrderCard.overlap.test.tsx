import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { BoardOrder } from '@/api/workshop'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { WorkshopOrderCardOverlay } from './WorkshopOrderCard'

/** AUT-3754: a card whose mechanic is booked twice says so in text. */
function renderCard(mechanicOverlap: boolean) {
  const order = {
    id: 'o1',
    orderNumber: 'WO-1',
    status: 'SCHEDULED',
    customer: null,
    vehicle: { id: 'v-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    tasks: [],
    mechanicOverlap,
  } as unknown as BoardOrder
  return render(
    <MemoryRouter>
      <WorkshopOrderCardOverlay order={order} />
    </MemoryRouter>,
  )
}

describe('WorkshopOrderCard double booking (AUT-3754)', () => {
  it.each([
    ['de', 'Zeit doppelt'],
    ['en', 'Double-booked'],
  ])('shows the mark in %s', async (language, text) => {
    await i18n.changeLanguage(language)
    await ensureNamespaceLoaded('workshop')
    renderCard(true)
    expect(screen.getByText(text)).toBeInTheDocument()
    await i18n.changeLanguage('de')
  })

  it('shows no mark without an overlap', () => {
    renderCard(false)
    expect(screen.queryByText('Zeit doppelt')).not.toBeInTheDocument()
  })
})
