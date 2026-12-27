import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { InventoryCountLine } from '@/api/inventory-counts'
import deInventory from '../../../../../locales/de/inventory.json'
import { InventoryCountLines } from './InventoryCountLines'

vi.mock('@/api/inventory', () => ({ useInventory: () => ({ data: { data: [] }, isFetching: false }) }))
vi.mock('@/access/use-access', async () => {
  const { toAccess } = await vi.importActual<typeof import('@/access/access')>('@/access/access')
  const access = toAccess({ role: 'ADMIN', permissions: ['stock.count'] } as never)
  return { useAccess: () => access }
})

const detail = deInventory.inventoryCounts.detail

function renderLine(unit: string) {
  const onEnter = vi.fn(() => Promise.resolve('saved' as const))
  const line = {
    id: 'line-1', catalogItemId: 'item-1', sku: '12345', itemName: 'Dichtring', unit, ean: null, oemNormalized: [],
    locationId: 'bin-1', locationCode: 'BIN-A1', expectedQtySnapshot: '10', countedQty: null, entries: [],
  } as unknown as InventoryCountLine
  render(
    <MemoryRouter>
      <InventoryCountLines
        lines={[line]}
        status="COUNTING"
        filter="all"
        onFilterChange={vi.fn()}
        actions={{
          canEnter: true,
          isWriting: false,
          onEnter,
          queued: [],
          isImplausible: () => false,
          count: { id: 'count-1', status: 'COUNTING', countNumber: 'IV-1' },
          canRequestRecount: false,
          onRequestRecount: vi.fn(),
        }}
      />
    </MemoryRouter>,
  )
  const field = screen.getByLabelText(detail.countedAria.replace('{{sku}}', '12345').replace('{{location}}', 'BIN-A1'))
  const button = screen.getByRole('button', { name: detail.enter })
  return { onEnter, field, button }
}

describe('InventoryCountLines counted quantity (AUT-3159)', () => {
  it.each([
    ['1.000', 'pcs', 1000],
    ['19,5', 'l', 19.5],
    ['0', 'pcs', 0],
  ])('WHEN %j is entered (%s) THEN %d is saved', async (typed, unit, saved) => {
    const { onEnter, field, button } = renderLine(unit)
    fireEvent.change(field, { target: { value: typed } })
    fireEvent.click(button)

    await waitFor(() => expect(onEnter).toHaveBeenCalledWith(expect.objectContaining({ id: 'line-1' }), saved, undefined))
  })

  it.each([
    ['2e2', 'pcs', deInventory.quantityField.unreadable],
    ['0,5', 'pcs', deInventory.quantityField.notWhole],
    ['-1', 'l', deInventory.quantityField.negative],
  ])('WHEN %j is typed (%s) THEN the field says why and nothing is sent', (typed, unit, reason) => {
    const { onEnter, field, button } = renderLine(unit)
    fireEvent.change(field, { target: { value: typed } })
    fireEvent.submit(field.closest('form')!)

    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription(reason)
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(reason)
    expect(onEnter).not.toHaveBeenCalled()
  })

  it('asks for the numeric keyboard', () => {
    const { field } = renderLine('pcs')

    expect(field).toHaveAttribute('inputmode', 'decimal')
    expect(field).not.toHaveAttribute('type', 'number')
  })

  it('WHEN an empty field is submitted THEN there is no reason line, only the message', () => {
    const error = vi.spyOn(toast, 'error')
    const { onEnter, field } = renderLine('pcs')
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    fireEvent.submit(field.closest('form')!)

    expect(error).toHaveBeenCalledWith(detail.invalidQuantity)
    expect(onEnter).not.toHaveBeenCalled()
  })
})
