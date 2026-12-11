import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deInventory } from '@/test/de-inventory'
import { AddItemDialog } from './AddItemDialog'

const groups = vi.hoisted(() => ({
  state: { data: undefined as undefined | Array<{ id: number; name: string; tax_rate: number; is_default: boolean }>, isError: false },
}))
vi.mock('@/api/useFinance', () => ({
  useRevenueGroups: () => ({ ...groups.state, isLoading: false }),
}))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/components/BrandCombobox', () => ({ BrandCombobox: () => null }))

const dialog = deInventory.addItemDialog
const onCreate = vi.fn()

function openAndSubmit(afterOpen?: () => void) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AddItemDialog onCreate={onCreate} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: new RegExp(dialog.trigger) }))
  fireEvent.change(screen.getByLabelText(dialog.sku), { target: { value: 'SKU-1' } })
  fireEvent.change(screen.getByLabelText(dialog.name), { target: { value: 'Winterreifen' } })
  fireEvent.change(screen.getByLabelText(dialog.costPrice), { target: { value: '1' } })
  fireEvent.change(screen.getByLabelText(dialog.retailPrice), { target: { value: '2' } })
  afterOpen?.()
  fireEvent.click(screen.getByRole('button', { name: dialog.submit }))
}

describe('AddItemDialog revenue group (AUT-2170)', () => {
  afterEach(() => {
    cleanup()
    onCreate.mockReset()
  })

  it('preselects the default group and sends it with the create', () => {
    groups.state = {
      data: [
        { id: 1, name: 'Teile', tax_rate: 20, is_default: true },
        { id: 2, name: 'Reifen', tax_rate: 20, is_default: false },
      ],
      isError: false,
    }
    openAndSubmit(() => expect(screen.getByTestId('inventory-revenue-group-select')).toHaveTextContent('Teile (20 %)'))
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ revenue_group_id: 1 }))
  })

  it('sends the group the user picked instead of the default', async () => {
    groups.state = {
      data: [
        { id: 1, name: 'Teile', tax_rate: 20, is_default: true },
        { id: 2, name: 'Reifen', tax_rate: 20, is_default: false },
      ],
      isError: false,
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AddItemDialog onCreate={onCreate} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: new RegExp(dialog.trigger) }))
    fireEvent.click(screen.getByTestId('inventory-revenue-group-select'))
    fireEvent.click(await screen.findByRole('option', { name: 'Reifen (20 %)' }))
    fireEvent.change(screen.getByLabelText(dialog.sku), { target: { value: 'SKU-2' } })
    fireEvent.change(screen.getByLabelText(dialog.name), { target: { value: 'Sommerreifen' } })
    fireEvent.change(screen.getByLabelText(dialog.costPrice), { target: { value: '1' } })
    fireEvent.change(screen.getByLabelText(dialog.retailPrice), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: dialog.submit }))
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ revenue_group_id: 2 }))
  })

  it('creates without a group and shows an error when the groups cannot be loaded', () => {
    groups.state = { data: undefined, isError: true }
    openAndSubmit(() => expect(screen.getByText(deInventory.revenueGroup.loadFailed)).toBeInTheDocument())
    expect(onCreate.mock.calls[0]?.[0]).not.toHaveProperty('revenue_group_id')
  })
})
