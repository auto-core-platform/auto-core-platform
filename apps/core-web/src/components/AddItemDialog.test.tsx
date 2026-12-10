import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { lookupInventorySku } from '@/api/inventory'
import { AddItemDialog } from './AddItemDialog'

vi.mock('@/api/inventory', () => ({ lookupInventorySku: vi.fn() }))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/components/BrandCombobox', () => ({ BrandCombobox: () => null }))

async function leaveSkuField(sku: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AddItemDialog onCreate={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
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

  it('clears the warning when the dialog is cancelled and reopened', async () => {
    vi.mocked(lookupInventorySku).mockResolvedValue('item-42')
    await leaveSkuField('OF-1007-MAH')
    expect(await screen.findByRole('alert')).toHaveTextContent('OF-1007-MAH')
    fireEvent.click(screen.getByRole('button', { name: /abbrechen|cancel/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button'))
    const field = await screen.findByPlaceholderText(/OF-1001/)
    expect(field).toHaveValue('')
    expect(field).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('stays silent when the lookup fails', async () => {
    vi.mocked(lookupInventorySku).mockRejectedValue(new Error('offline'))
    await leaveSkuField('NEW-2')
    await waitFor(() => expect(lookupInventorySku).toHaveBeenCalledWith('NEW-2'))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
