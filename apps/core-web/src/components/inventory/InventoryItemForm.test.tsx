import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditInventoryItemDialog } from './EditInventoryItemDialog'
import * as inventoryApi from '@/api/inventory'
import { deInventory } from '@/test/de-inventory'
import deErrors from '../../../../../locales/de/errors.json'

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

  it('names both margins in the edit dialog when the stock average differs from the purchase price (AUT-3145)', () => {
    render(
      <EditInventoryItemDialog
        open
        onOpenChange={vi.fn()}
        item={{
          id: 'item-1',
          sku: 'SKU-1',
          name: 'Filter',
          brand: 'OEM',
          price: 20,
          cost_price: 10,
          status: 'IN_STOCK',
          quantity_available: 10,
          unit: 'pcs',
          warehouse_location: 'Bin A',
          revision: 1,
          cost_summary: { average_unit_cost: '25.0000', valued_quantity: '10.000', stock_value: '250.00', last_purchase: null },
        }}
      />,
    )

    const hint = screen.getByTestId('price-margin-hint')
    expect(hint).toHaveTextContent('EK:')
    expect(hint).toHaveTextContent('Ø:')
    expect(screen.getByText(deInventory.priceMargin.belowAverage)).toBeInTheDocument()
  })

  it('sends the revision the dialog was opened with (AUT-4435)', async () => {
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
        revision: 42,
      })
    })
  })

  it('sends a changed exchange part with its core charge (AUT-644)', async () => {
    render(
      <EditInventoryItemDialog
        open
        onOpenChange={vi.fn()}
        item={{
          id: 'item-1',
          sku: 'SKU-1',
          name: 'Lichtmaschine',
          brand: 'OEM',
          price: 500,
          cost_price: 300,
          status: 'IN_STOCK',
          quantity_available: 1,
          unit: 'pcs',
          warehouse_location: 'Bin A',
          revision: 42,
        }}
      />,
    )

    fireEvent.click(screen.getByRole('checkbox', { name: deInventory.coreParts.exchange }))
    fireEvent.change(screen.getByLabelText(deInventory.coreParts.charge), { target: { value: '50,00' } })
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({ is_exchange_part: true, core_charge_net: 50 })
    expect(mutateAsync.mock.calls[0]?.[0]).not.toHaveProperty('is_starter_battery')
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

  it('ERROR: WHEN the save is refused as outdated THEN the conflict message and current values show and typed values stay (AUT-4435)', async () => {
    mutateAsync.mockRejectedValueOnce({ data: { code: 'CATALOG_ITEM_CHANGED' } })
    const current = { ...baseItem, price: 12, cost_price: 7, revision: 43 }
    vi.mocked(inventoryApi.useReloadInventoryItem).mockReturnValue(vi.fn().mockResolvedValue(current))
    const onOpenChange = vi.fn()
    render(<EditInventoryItemDialog open onOpenChange={onOpenChange} item={baseItem} />)
    const name = screen.getByLabelText(deInventory.dialogs.editItem.name)
    const cost = screen.getByLabelText(deInventory.dialogs.editItem.costPrice)

    fireEvent.change(name, { target: { value: 'Filter neu' } })
    fireEvent.change(cost, { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    const notice = await screen.findByRole('alert')
    expect(notice).toHaveTextContent(deInventory.dialogs.editItem.changedElsewhere)
    expect(notice).toHaveTextContent(`${deInventory.dialogs.editItem.costPrice} aktuell:`)
    expect(notice).not.toHaveTextContent(`${deInventory.dialogs.editItem.retailPrice} aktuell:`)
    expect(screen.getByLabelText(deInventory.dialogs.editItem.retailPrice)).toHaveValue('12')
    expect(name).toHaveValue('Filter neu')
    expect(cost).toHaveValue('8')
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(mutateAsync).toHaveBeenLastCalledWith({
      sku: 'SKU-1',
      name: 'Filter neu',
      cost_price: 8,
      retail_price: 12,
      brandId: undefined,
      revision: 43,
    })
  })

  it('ERROR: WHEN the dialog is closed while a save is refused as outdated THEN a toast still says so (AUT-4435)', async () => {
    let refuse = (_reason: unknown) => {}
    mutateAsync.mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)))
    const { unmount } = render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={baseItem} />)
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())

    unmount()
    refuse({ data: { code: 'CATALOG_ITEM_CHANGED' } })

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes.CATALOG_ITEM_CHANGED))
  })

  it('keeps the opened values and revision when the item is refetched behind the open dialog (AUT-4435)', async () => {
    const props = { open: true, onOpenChange: vi.fn() }
    const { rerender } = render(<EditInventoryItemDialog {...props} item={baseItem} />)
    fireEvent.change(screen.getByLabelText(deInventory.dialogs.editItem.name), { target: { value: 'Filter neu' } })

    rerender(<EditInventoryItemDialog {...props} item={{ ...baseItem, price: 12, revision: 43 }} />)
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({ name: 'Filter neu', retail_price: 12.5, revision: 42 })
  })

  it('suggests the rule retail price after the cost changed and applies it (AUT-2179)', async () => {
    render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={baseItem} />)
    expect(screen.queryByTestId('retail-suggestion')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(deInventory.dialogs.editItem.costPrice), { target: { value: '8.4' } })
    fireEvent.click(await screen.findByRole('button', { name: deInventory.retailSuggestion.apply }))
    expect(screen.getByLabelText(deInventory.dialogs.editItem.retailPrice)).toHaveValue('13.9')
  })

  const numbered = {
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
    ean: '4006381333931',
    oem_numbers: ['A1', 'B2'],
    superseded_by: { id: 'item-2', sku: 'SKU-2' },
  }
  const save = () => fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))
  const renderNumbered = () => {
    render(
      <MemoryRouter>
        <EditInventoryItemDialog open onOpenChange={vi.fn()} item={numbered} />
      </MemoryRouter>,
    )
  }

  it('sends only the changed numbers and clears the removed ones (AUT-3132)', async () => {
    renderNumbered()
    fireEvent.change(screen.getByLabelText(deInventory.itemNumbers.ean), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: deInventory.itemNumbers.removeSuccessor }))
    save()

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    const sent = mutateAsync.mock.calls[0]?.[0]
    expect(sent).toMatchObject({ ean: null, superseded_by_id: null })
    expect(sent).not.toHaveProperty('oem_numbers')
  })

  it('does not save on the Enter a scanner sends in the EAN field (AUT-3132)', () => {
    renderNumbered()
    expect(fireEvent.keyDown(screen.getByLabelText(deInventory.itemNumbers.ean), { key: 'Enter' })).toBe(false)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('names the article that holds a refused EAN and links to it, without a toast (AUT-3132)', async () => {
    mutateAsync.mockRejectedValueOnce({
      status: 409,
      data: { code: 'INVENTORY_ITEM_EAN_EXISTS', ean: '5901234123457', sku: 'OF-1001', itemId: 'item-7' },
    })
    renderNumbered()
    fireEvent.change(screen.getByLabelText(deInventory.itemNumbers.ean), { target: { value: '5901234123457' } })
    save()

    expect(await screen.findByRole('alert')).toHaveTextContent('EAN bereits bei OF-1001.')
    expect(screen.getByRole('link', { name: deInventory.itemNumbers.openItem })).toHaveAttribute('href', '/inventory/item-7/ledger?sku=OF-1001')
    expect(toast.error).not.toHaveBeenCalled()
  })

  const levelled = {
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
    min_stock: 2,
    refill_to: 6,
  }

  it('WHEN the minimum stock is changed THEN both stock levels are sent (AUT-3142)', async () => {
    render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={levelled} />)

    expect(screen.getByLabelText(deInventory.stockLevel.minStock)).toHaveValue('2')
    fireEvent.change(screen.getByLabelText(deInventory.stockLevel.minStock), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({ min_stock: 4, refill_to: 6 })
  })

  it('WHEN the refill quantity is below the minimum THEN saving is blocked with the reason (AUT-3142)', () => {
    render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={levelled} />)

    fireEvent.change(screen.getByLabelText(deInventory.stockLevel.refillTo), { target: { value: '1' } })

    expect(screen.getByRole('alert')).toHaveTextContent(deInventory.stockLevel.errors.belowMin)
    expect(screen.getByRole('button', { name: deInventory.actions.saveChanges })).toBeDisabled()
    expect(screen.getByText(deInventory.stockLevel.fixReason)).toBeInTheDocument()
  })

  it('WHEN a stored minimum of 1.125 l is read back THEN it is shown with a comma and sent unchanged (AUT-3142)', async () => {
    render(<EditInventoryItemDialog open onOpenChange={vi.fn()} item={{ ...levelled, unit: 'l', min_stock: 1.125, refill_to: 1000 }} />)

    expect(screen.getByLabelText(deInventory.stockLevel.minStock)).toHaveValue('1,125')
    expect(screen.getByLabelText(deInventory.stockLevel.refillTo)).toHaveValue('1000')
    fireEvent.change(screen.getByLabelText(deInventory.stockLevel.refillTo), { target: { value: '1.500' } })
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.saveChanges }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({ min_stock: 1.125, refill_to: 1500 })
  })
})
