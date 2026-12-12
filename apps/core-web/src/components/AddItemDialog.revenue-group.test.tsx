import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deInventory } from '@/test/de-inventory'
import type { AddItemDraft } from '@/components/add-item-form'
import { AddItemDialog } from './AddItemDialog'

vi.mock('@/api/useFinance', () => ({
  useRevenueGroups: () => ({
    data: [
      { id: 1, name: 'Teile', tax_rate: 20, is_default: true, is_active: true },
      { id: 2, name: 'Reifen', tax_rate: 20, is_default: false, is_active: true },
      { id: 3, name: 'Altgruppe', tax_rate: 20, is_default: false, is_active: false },
    ],
    isLoading: false,
    isError: false,
  }),
}))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/components/BrandCombobox', () => ({ BrandCombobox: () => null }))

const dialog = deInventory.addItemDialog
const onCreate = vi.fn()
const select = () => screen.getByTestId('inventory-revenue-group-select')

function renderDialog(draft?: AddItemDraft) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AddItemDialog onCreate={onCreate} draft={draft} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  if (!draft) fireEvent.click(screen.getByRole('button', { name: new RegExp(dialog.trigger) }))
}

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText(dialog.sku), { target: { value: 'SKU-1' } })
  fireEvent.change(screen.getByLabelText(dialog.name), { target: { value: 'Winterreifen' } })
  fireEvent.change(screen.getByLabelText(dialog.costPrice), { target: { value: '1' } })
  fireEvent.change(screen.getByLabelText(dialog.retailPrice), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: dialog.submit }))
}

describe('AddItemDialog revenue group (AUT-2170)', () => {
  afterEach(() => {
    cleanup()
    onCreate.mockReset()
  })

  it('creates without a group when "Keine Erlösgruppe" overrides the default', async () => {
    renderDialog()
    fireEvent.click(select())
    fireEvent.click(await screen.findByRole('option', { name: deInventory.revenueGroup.none }))
    fillAndSubmit()
    expect(onCreate.mock.calls[0]?.[0]).not.toHaveProperty('revenue_group_id')
  })

  it('reopens a refused create with the group it was sent with', () => {
    renderDialog({
      payload: { sku: 'SKU-9', name: 'Reifen', cost_price: 1, retail_price: 2, revenue_group_id: 2 },
      errors: {},
    } as AddItemDraft)
    expect(select()).toHaveTextContent('Reifen (20 %)')
  })
  it('does not offer a deactivated group (AUT-2169)', async () => {
    renderDialog()
    fireEvent.click(select())
    await screen.findByRole('option', { name: 'Reifen (20 %)' })
    expect(screen.queryByRole('option', { name: /Altgruppe/ })).not.toBeInTheDocument()
  })
})
