import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PurchaseOrderItem } from '@/api/types'
import { UnitCostCell } from '../PurchaseOrderUnitCostCell'
import { WithoutOrderBadge } from '../WithoutOrderBadge'

const item = (cost_estimated: boolean) =>
  ({ id: 'poi-1', unit_cost: 8, quantity_received: 1, cost_estimated }) as unknown as PurchaseOrderItem

const renderCell = (estimated: boolean) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <UnitCostCell orderId="po-1" item={item(estimated)} editable={false} />
    </QueryClientProvider>,
  )

describe('order marks (AUT-4595)', () => {
  it('marks an estimated cost until the bill sets it', () => {
    renderCell(true)
    expect(screen.getByText('geschätzt')).toBeInTheDocument()
  })

  it('shows a known cost without a mark', () => {
    renderCell(false)
    expect(screen.queryByText('geschätzt')).not.toBeInTheDocument()
  })

  it('names an order that was booked without a purchase order', () => {
    render(<WithoutOrderBadge withoutOrder />)
    expect(screen.getByText('Ohne Bestellung')).toBeInTheDocument()
  })
})
