import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { deInventory } from '@/test/de-inventory'
import { InventoryItemInfoCard } from './InventoryItemInfoCard'

vi.mock('@/api/useFinance', () => ({ useRevenueGroups: () => ({ data: [] }) }))

const item = {
  id: 'item-1',
  sku: 'SKU-1',
  name: 'Filter',
  brand: 'OEM',
  price: 12.5,
  status: 'IN_STOCK' as const,
  quantity_available: 3,
  unit: 'pcs',
  warehouse_location: null,
  revision: 1,
}

const renderCard = (extra: object) =>
  render(
    <MemoryRouter>
      <InventoryItemInfoCard item={{ ...item, ...extra }} />
    </MemoryRouter>,
  )

describe('InventoryItemInfoCard further numbers (AUT-3132)', () => {
  afterEach(cleanup)

  it('WHEN the article has an EAN and OE numbers THEN the detail shows both', () => {
    renderCard({ ean: '4006381333931', oem_numbers: ['A1', 'B2'] })
    expect(screen.getByTestId('item-ean')).toHaveTextContent(`${deInventory.itemNumbers.ean}4006381333931`)
    expect(screen.getByTestId('item-oem-numbers')).toHaveTextContent(`${deInventory.itemNumbers.oem}A1, B2`)
  })

  it('WHEN the article has neither THEN no empty rows appear', () => {
    renderCard({ ean: null, oem_numbers: [] })
    expect(screen.queryByTestId('item-ean')).toBeNull()
    expect(screen.queryByTestId('item-oem-numbers')).toBeNull()
  })
})
