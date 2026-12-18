import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { PlannerTyreChip } from './PlannerTyreChip'

const set = (id: string, season: 'SUMMER' | 'WINTER') => ({
  id,
  label: `Satz ${id}`,
  season,
  locationCode: 'RL-A',
  binLabel: '01',
  worstStatus: 'OK' as const,
})

describe('PlannerTyreChip', () => {
  it('shows an icon and explains the shelf and the extra sets in tooltip and aria-label', () => {
    const booking = {
      orderId: '0001',
      scheduledStartAt: '2026-11-20T08:00:00Z',
      tyreSets: [set('a', 'WINTER'), set('b', 'SUMMER')],
    } as unknown as PlannerBooking
    render(
      <MemoryRouter>
        <PlannerTyreChip booking={booking} />
      </MemoryRouter>,
    )
    const chip = screen.getByTestId('planner-tyre-chip-0001')
    expect(chip).toHaveTextContent('RL-A · 01')
    expect(chip.querySelector('svg')).not.toBeNull()
    expect(chip.getAttribute('title')).toContain('+1 weiterer Satz')
    expect(chip.getAttribute('aria-label')).toContain('+1 weiterer Satz')
  })
})
