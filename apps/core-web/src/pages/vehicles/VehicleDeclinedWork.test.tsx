import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { ensureNamespaceLoaded } from '@/lib/i18n'
import { VehicleDeclinedWork } from './VehicleDeclinedWork'

const query = vi.hoisted(() => ({ value: {} as { data?: unknown[]; isError?: boolean } }))

vi.mock('@/api/workshop-estimates', () => ({ useVehicleDeclinedWork: () => query.value }))
vi.mock('@/access/use-access', () => ({ useAccess: () => null }))

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

afterEach(cleanup)

const renderSection = () =>
  render(
    <MemoryRouter>
      <VehicleDeclinedWork vehicleId='v1' />
    </MemoryRouter>,
  )

describe('VehicleDeclinedWork (AUT-3886)', () => {
  it('lists a declined task with its date, amount and order link', () => {
    query.value = {
      data: [
        { title: 'Ölwechsel', declined_at: new Date().toISOString(), gross: '119.99', estimate_number: 'KV-1', workshop_order_id: 'o1', order_number: 'WO-1' },
      ],
    }
    renderSection()
    expect(screen.getByText('Empfohlen, abgelehnt')).toBeTruthy()
    expect(screen.getByRole('link').getAttribute('href')).toBe('/workshop/orders/o1')
    expect(screen.getByRole('link').textContent).toMatch(/Ölwechsel.*abgelehnt am.*WO-1.*119,99/)
  })

  it('renders nothing for a vehicle without declined work', () => {
    query.value = { data: [] }
    const { container } = renderSection()
    expect(container.textContent).toBe('')
  })

  it('says when the list could not be loaded', () => {
    query.value = { isError: true }
    const { container } = renderSection()
    expect(container.textContent).toBe('Abgelehnte Arbeiten konnten nicht geladen werden.')
  })
})
