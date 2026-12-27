import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { lookupInventorySku } from '@/api/inventory'
import { AddItemDialog } from './AddItemDialog'

vi.mock('@/api/inventory', () => ({ lookupInventorySku: vi.fn() }))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/components/BrandCombobox', () => ({ BrandCombobox: () => null }))

const oil = { itemId: 'item-oil', sku: 'AU-OEL-5W30', brandId: null, unit: 'l', quantityAvailable: 20.8 }

async function leaveSkuField(sku: string, onCreate = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AddItemDialog onCreate={onCreate} />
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
    vi.mocked(lookupInventorySku).mockResolvedValue({ itemId: 'item-42', similar: [] })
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

function fillRestAndSubmit() {
  fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Motoröl' } })
  fireEvent.change(screen.getByLabelText(/Einkaufspreis/), { target: { value: '5' } })
  fireEvent.change(screen.getByLabelText(/Verkaufspreis/), { target: { value: '9' } })
  fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }))
}

describe('AddItemDialog similar part number (AUT-3130)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('warns with stock and a link for the same brand and creates only after the confirmation', async () => {
    vi.mocked(lookupInventorySku).mockResolvedValue({ itemId: null, similar: [oil] })
    const onCreate = vi.fn()
    await leaveSkuField('AUOEL5W30', onCreate)

    expect(await screen.findByRole('alert')).toHaveTextContent('Gleiche Marke, ähnlicher Artikel: AU-OEL-5W30 · 20,8 l')
    expect(screen.getByRole('link', { name: 'Artikel öffnen' })).toHaveAttribute('href', '/inventory/item-oil/ledger?sku=AU-OEL-5W30')

    fillRestAndSubmit()
    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByText('Bitte bestätigen')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Trotzdem anlegen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }))
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ sku: 'AUOEL5W30', confirm_similar_sku: true }))
  })

  it('only hints at another brand and creates without a confirmation', async () => {
    vi.mocked(lookupInventorySku).mockResolvedValue({ itemId: null, similar: [{ ...oil, brandId: 7 }] })
    const onCreate = vi.fn()
    await leaveSkuField('au oel 5w30', onCreate)

    expect(await screen.findByText(/^Ähnlicher/)).toHaveTextContent('Ähnlicher Artikel vorhanden: AU-OEL-5W30 · 20,8 l')
    expect(screen.queryByRole('checkbox', { name: 'Trotzdem anlegen' })).toBeNull()

    fillRestAndSubmit()
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate.mock.calls[0]?.[0]).not.toHaveProperty('confirm_similar_sku')
  })
})

describe('AddItemDialog stock levels (AUT-3142)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('creates the article with minimum stock and refill quantity', async () => {
    vi.mocked(lookupInventorySku).mockResolvedValue({ itemId: null, similar: [] })
    const onCreate = vi.fn()
    await leaveSkuField('NEW-3', onCreate)
    fireEvent.change(screen.getByLabelText('Mindestbestand'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Auffüllen auf'), { target: { value: '6' } })
    fillRestAndSubmit()
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ min_stock: 2, refill_to: 6 }))
  })

  it('creates nothing while the refill quantity has no minimum', async () => {
    vi.mocked(lookupInventorySku).mockResolvedValue({ itemId: null, similar: [] })
    const onCreate = vi.fn()
    await leaveSkuField('NEW-4', onCreate)
    fireEvent.change(screen.getByLabelText('Auffüllen auf'), { target: { value: '6' } })
    fillRestAndSubmit()
    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByText('Mindestbestand fehlt')).toBeInTheDocument()
  })
})
