import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { IntakeActiveOrderLines, type IntakeActiveOrder } from './IntakeVehicleOrder'

const order = (id: string, number: string, status: 'INTAKE' | 'SCHEDULED'): IntakeActiveOrder => ({
  id,
  order_number: number,
  status,
  scheduled_start_at: status === 'SCHEDULED' ? '2026-12-07T07:00:00.000Z' : null,
  updated_at: '2026-12-01T07:00:00.000Z',
})

function renderLines(orders: IntakeActiveOrder[]) {
  render(
    <MemoryRouter>
      <IntakeActiveOrderLines orders={orders} />
    </MemoryRouter>,
  )
}

describe('IntakeActiveOrderLines (AUT-4395)', () => {
  afterEach(cleanup)

  it('WHEN a vehicle has two open orders THEN both show and each opens its order', () => {
    renderLines([order('wo-1', 'WO-2026-0001', 'INTAKE'), order('wo-2', 'WO-2026-0002', 'SCHEDULED')])

    expect(screen.getByRole('link', { name: /WO-2026-0001/ })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.getByRole('link', { name: /WO-2026-0002/ })).toHaveAttribute('href', '/workshop/orders/wo-2')
  })

  it('WHEN a vehicle has one open order THEN it shows as text, as the card already offers to open it', () => {
    renderLines([order('wo-1', 'WO-2026-0001', 'INTAKE')])

    expect(screen.getByTestId('intake-active-order')).toHaveTextContent('WO-2026-0001')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('WHEN a vehicle has no open order THEN nothing shows', () => {
    renderLines([])

    expect(screen.queryByTestId('intake-active-order')).not.toBeInTheDocument()
  })
})
