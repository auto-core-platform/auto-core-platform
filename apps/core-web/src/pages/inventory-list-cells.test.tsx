import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { InventoryItem } from '@/api/types'
import { InventoryQuantityCell } from './inventory-list-cells'

const item = (quantity_available: number): InventoryItem => ({
  id: 'item-1',
  sku: 'OF-1007-MAH',
  name: 'Ölfilter',
  brand: 'Mahle',
  price: 12,
  status: 'IN_STOCK',
  quantity_available,
  warehouse_location: 'A-1',
  revision: 0,
})

describe('InventoryQuantityCell (AUT-1439)', () => {
  afterEach(cleanup)

  it('WHEN 14 pieces are available THEN the cell shows "14 Stk." without low-stock marking', () => {
    render(<InventoryQuantityCell item={item(14)} />)
    expect(screen.getByText('14 Stk.')).not.toHaveClass('text-destructive')
    expect(screen.queryByText(/Niedriger Bestand/)).not.toBeInTheDocument()
  })

  it('WHEN the quantity is above 999 THEN the de-AT thousands separator is used', () => {
    render(<InventoryQuantityCell item={item(12345)} />)
    expect(screen.getByText(/^12\.345 Stk\.$|^12\s?345 Stk\.$/)).toBeInTheDocument()
  })

  it.each([0, 1, 2])('WHEN %i pieces are available THEN the cell is highlighted and labelled low stock', (qty) => {
    render(<InventoryQuantityCell item={item(qty)} />)
    expect(screen.getByText(`${qty} Stk.`)).toHaveClass('text-destructive')
    expect(screen.getByText('(Niedriger Bestand)')).toBeInTheDocument()
  })

  it('WHEN the quantity is 3 THEN it is not highlighted', () => {
    render(<InventoryQuantityCell item={item(3)} />)
    expect(screen.getByText('3 Stk.')).not.toHaveClass('text-destructive')
  })

  it('WHEN the quantity is missing THEN nothing is rendered', () => {
    const { container } = render(<InventoryQuantityCell item={{ ...item(1), quantity_available: Number.NaN }} />)
    expect(container).toBeEmptyDOMElement()
  })
})
