import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { lookupInventorySku } from '@/api/inventory'
import { AddItemDialog } from './AddItemDialog'

vi.mock('@/api/inventory', () => ({ lookupInventorySku: vi.fn() }))
vi.mock('@/components/BrandCombobox', () => ({ BrandCombobox: () => null }))

async function leaveSkuField(sku: string) {
  render(
    <MemoryRouter>
      <AddItemDialog onCreate={vi.fn()} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button'))
  const field = await screen.findByPlaceholderText(/OF-1001/)
  fireEvent.change(field, { target: { value: sku } })
  fireEvent.blur(field)
}

describe('AddItemDialog SKU check (AUT-1459)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('names an existing SKU at the field and links to the item', async () => {
    vi.mocked(lookupInventorySku).mockResolvedValue('item-42')
    await leaveSkuField('OF-1007-MAH')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('OF-1007-MAH')
    expect(screen.getByRole('link')).toHaveAttribute('href', '/inventory/item-42/ledger?sku=OF-1007-MAH')
  })

  it('shows nothing for a free SKU', async () => {
    vi.mocked(lookupInventorySku).mockResolvedValue(null)
    await leaveSkuField('NEW-1')
    await waitFor(() => expect(lookupInventorySku).toHaveBeenCalledWith('NEW-1'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('stays silent when the lookup fails', async () => {
    vi.mocked(lookupInventorySku).mockRejectedValue(new Error('offline'))
    await leaveSkuField('NEW-2')
    await waitFor(() => expect(lookupInventorySku).toHaveBeenCalled())
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
