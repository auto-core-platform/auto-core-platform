import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditInventoryItemDialog } from './EditInventoryItemDialog'
import * as inventoryApi from '@/api/inventory'
import { deInventory } from '@/test/de-inventory'

vi.mock('@/api/inventory')
vi.mock('@/api/margin-rules', () => ({
  useRetailSuggestion: () => ({ data: { retail_price: 13.9, rule_name: 'Kleinteile' } }),
}))
vi.mock('@/components/BrandCombobox', () => ({
  BrandCombobox: () => null,
}))
const revenueGroups = vi.hoisted(() => ({
  data: [
    { id: 1, name: 'Teile', tax_rate: 20, account_number: '4000', is_default: true, is_active: true },
    { id: 2, name: 'Reifen', tax_rate: 20, account_number: '4010', is_default: false, is_active: true },
  ],
}))
vi.mock('@/api/useFinance', () => ({
  useRevenueGroups: () => ({ data: revenueGroups.data, isLoading: false, isError: false }),
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

describe('InventoryItemForm', () => {
  const mutateAsync = vi.fn().mockResolvedValue({ id: 'item-1' })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(inventoryApi.useUpdateInventoryItem).mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof inventoryApi.useUpdateInventoryItem>)
  })

  afterEach(() => {
    cleanup()
  })

  it('edit form omits revision', async () => {
    render(
      <EditInventoryItemDialog
        open
        onOpenChange={vi.fn()}
        item={{
          id: 'item-1',
          sku: 'SKU-1',
          name: 'Filter',
          brand: 'OEM',
          price: 12.5,
          cost_price: 6,
          status: 'IN_STOCK',
          quantity_available: 3,
          unit: 'pcs',
          warehouse_location: 'Bin A',
          revision: 42,
        }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        sku: 'SKU-1',
        name: 'Filter',
        cost_price: 6,
        retail_price: 12.5,
        brandId: undefined,
      })
    })
    expect(mutateAsync.mock.calls[0]?.[0]).not.toHaveProperty('revision')
  })

  it('keeps a stored unit outside the list when only the price changes (AUT-1466)', async () => {
    render(
      <EditInventoryItemDialog
        open
        onOpenChange={vi.fn()}
        item={{
          id: 'item-1',
          sku: 'SKU-1',
          name: 'Filter',
          brand: 'OEM',
          price: 12.5,
          cost_price: 6,
          status: 'IN_STOCK',
          quantity_available: 2.5,
          unit: 'L',
          warehouse_location: 'Bin A',
          revision: 42,
        }}
      />,
    )

    expect(screen.getByTestId('inventory-unit-select')).toHaveTextContent('L')
    fireEvent.change(screen.getByLabelText(deInventory.dialogs.editItem.retailPrice), { target: { value: '13' } })
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({ retail_price: 13 })
    expect(mutateAsync.mock.calls[0]?.[0]).not.toHaveProperty('unit')
  })

  it.each([
    [true, true],
    [false, false],
  ])('WHEN unit_locked is %s THEN the unit select disabled=%s and the reason line shows only while locked (AUT-2554)', (locked, shown) => {
    render(
      <EditInventoryItemDialog
        open
        onOpenChange={vi.fn()}
        item={{
          id: 'item-1',
          sku: 'SKU-1',
          name: 'Filter',
          brand: 'OEM',
          price: 12.5,
          cost_price: 6,
          status: 'IN_STOCK',
          quantity_available: 2,
          unit: 'pcs',
          unit_locked: locked,
          warehouse_location: 'Bin A',
          revision: 42,
        }}
      />,
    )

    const select = screen.getByTestId('inventory-unit-select')
    expect(select.hasAttribute('disabled')).toBe(shown)
    if (shown) {
      expect(screen.getByText(deInventory.unit.locked)).toBeInTheDocument()
      expect(select).toHaveAttribute('aria-describedby', 'edit-unit-locked')
    } else {
      expect(screen.queryByText(deInventory.unit.locked)).not.toBeInTheDocument()
    }
  })

  it('shows field errors and sends no update for whitespace-only name and SKU', async () => {
    render(
      <EditInventoryItemDialog
        open
        onOpenChange={vi.fn()}
        item={{
          id: 'item-1',
          sku: 'SKU-1',
          name: 'Filter',
          brand: 'OEM',
          price: 12.5,
          cost_price: 6,
          status: 'IN_STOCK',
          quantity_available: 3,
          unit: 'pcs',
          warehouse_location: 'Bin A',
          revision: 42,
        }}
      />,
    )

    fireEvent.change(screen.getByLabelText(deInventory.dialogs.editItem.sku), { target: { value: '   ' } })
    fireEvent.change(screen.getByLabelText(deInventory.dialogs.editItem.name), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    expect(await screen.findAllByText(deInventory.addItemDialog.errors.required)).toHaveLength(2)
    expect(screen.getByLabelText(deInventory.dialogs.editItem.name).getAttribute('aria-invalid')).toBe('true')
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  const baseItem = {
    id: 'item-1',
    sku: 'SKU-1',
    name: 'Filter',
    brand: 'OEM',
    price: 12.5,
    cost_price: 6,
    status: 'IN_STOCK' as const,
    quantity_available: 3,
    unit: 'pcs',
    warehouse_location: 'Bin A',
    revision: 42,
  }

  it.each(['', '-1', 'abc'])('EMPTY: WHEN the retail price is %j THEN Speichern is disabled with the reason under it and nothing is sent', (typed) => {
    render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={baseItem} />)
    fireEvent.change(screen.getByLabelText(deInventory.dialogs.editItem.retailPrice), { target: { value: typed } })

    const button = screen.getByRole('button', { name: deInventory.actions.saveChanges })
    expect(button).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deInventory.dialogs.editItem.priceInvalid)
    expect(button).toHaveAccessibleDescription(deInventory.dialogs.editItem.priceInvalid)
    expect(screen.getByLabelText(deInventory.dialogs.editItem.retailPrice).closest('form')).toHaveProperty('noValidate', true)
    fireEvent.click(button)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('shows the stored revenue group and sends the new one when changed (AUT-2170)', async () => {
    render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={{ ...baseItem, revenue_group_id: 1 }} />)

    const select = screen.getByTestId('inventory-revenue-group-select')
    expect(select).toHaveTextContent('Teile (20 %)')
    fireEvent.click(select)
    fireEvent.click(await screen.findByRole('option', { name: 'Reifen (20 %)' }))
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({ revenue_group_id: 2 })
  })

  it('leaves an item without group untouched when only the price changes (AUT-2170)', async () => {
    render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={baseItem} />)

    expect(screen.getByTestId('inventory-revenue-group-select')).toHaveTextContent(deInventory.revenueGroup.none)
    fireEvent.change(screen.getByLabelText(deInventory.dialogs.editItem.retailPrice), { target: { value: '13' } })
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0]?.[0]).not.toHaveProperty('revenue_group_id')
  })

  it('suggests the rule retail price after the cost changed and applies it (AUT-2179)', async () => {
    render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={baseItem} />)
    expect(screen.queryByTestId('retail-suggestion')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(deInventory.dialogs.editItem.costPrice), { target: { value: '8.4' } })
    fireEvent.click(await screen.findByRole('button', { name: deInventory.retailSuggestion.apply }))
    expect(screen.getByLabelText(deInventory.dialogs.editItem.retailPrice)).toHaveValue('13.9')
  })
})
