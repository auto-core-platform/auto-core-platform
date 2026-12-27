import { fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import { InventoryCountAddLineDialog } from './InventoryCountAddLineDialog'

const mutate = vi.fn()
vi.mock('@/api/inventory', () => ({ useInventory: () => ({ data: { data: [] }, isFetching: false }) }))
vi.mock('@/api/inventory-counts', () => ({ useAddInventoryCountLine: () => ({ mutate, isPending: false }) }))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/components/inventory/BinPicker', () => ({
  BinPicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange('bin-1')}>
      pick bin
    </button>
  ),
}))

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

  it('WHEN there is no network THEN the message says so and the quantity stays in the field (AUT-3167)', () => {
    const error = vi.spyOn(toast, 'error')
    mutate.mockImplementationOnce((_input, options) => options.onError(new TypeError('Failed to fetch')))
    renderDialog('l')
    fireEvent.click(screen.getByRole('button', { name: 'pick bin' }))
    fireEvent.change(screen.getByLabelText(addLine.quantity), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: addLine.submit }))

    expect(error).toHaveBeenCalledWith(deInventory.inventoryCounts.queue.notSent)
    expect(screen.getByLabelText(addLine.quantity)).toHaveValue('3')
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

  it('WHEN "1.000" pieces are added THEN 1000 is sent, never 1 (AUT-3159)', () => {
    mutate.mockClear()
    renderDialog('pcs')
    fireEvent.click(screen.getByRole('button', { name: 'pick bin' }))
    fireEvent.change(screen.getByLabelText(addLine.quantity), { target: { value: '1.000' } })
    fireEvent.click(screen.getByRole('button', { name: addLine.submit }))

    expect(mutate).toHaveBeenCalledWith({ catalogItemId: 'i-1', locationId: 'bin-1', quantity: 1000 }, expect.anything())
  })
})
