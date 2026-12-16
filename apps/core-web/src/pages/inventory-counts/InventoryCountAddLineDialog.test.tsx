import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import { InventoryCountAddLineDialog } from './InventoryCountAddLineDialog'

const mutate = vi.fn()
vi.mock('@/api/inventory', () => ({ useInventory: () => ({ data: { data: [] }, isFetching: false }) }))
vi.mock('@/api/inventory-counts', () => ({ useAddInventoryCountLine: () => ({ mutate, isPending: false }) }))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/components/inventory/BinPicker', () => ({ BinPicker: () => null }))

const addLine = deInventory.inventoryCounts.addLine

function renderDialog(unit: string) {
  render(<InventoryCountAddLineDialog countId="count-1" open onOpenChange={vi.fn()} initialItem={{ id: 'i-1', sku: 'SKU-1', name: 'Filter', unit }} />)
}

describe('InventoryCountAddLineDialog quantity', () => {
  it.each([
    ['', deInventory.quantityField.required],
    ['-1', deInventory.quantityField.negative],
    ['abc', deInventory.quantityField.unreadable],
  ])('EMPTY: WHEN the counted quantity is %j THEN the button is disabled with the reason under it', (typed, reason) => {
    renderDialog('l')
    if (typed) fireEvent.change(screen.getByLabelText(addLine.quantity), { target: { value: typed } })

    const button = screen.getByRole('button', { name: addLine.submit })
    expect(button).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(reason)
    expect(button).toHaveAccessibleDescription(reason)
  })

  it('WHEN a piece item is counted with 2,5 THEN "Nur ganze Stück" is the reason, and 0 stays allowed', () => {
    renderDialog('pcs')
    const field = screen.getByLabelText(addLine.quantity)
    fireEvent.change(field, { target: { value: '2,5' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deInventory.quantityField.notWhole)

    fireEvent.change(field, { target: { value: '0' } })
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    expect(screen.getByRole('button', { name: addLine.submit })).toBeEnabled()
  })
})
