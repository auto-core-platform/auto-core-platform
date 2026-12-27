import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PurchaseOrderItem } from '@/api/types'
import { UnitCostCell } from './PurchaseOrderUnitCostCell'

const mutate = vi.fn()
vi.mock('@/api/purchase-orders', () => ({ useUpdatePOItem: () => ({ mutate }) }))

const item = { id: 'item-1', unit_cost: 0.034, quantity_received: 0 } as unknown as PurchaseOrderItem

function open() {
  render(<UnitCostCell orderId="order-1" item={item} editable />)
  fireEvent.click(screen.getByRole('button'))
  return screen.getByRole('textbox')
}

describe('PO line unit cost (AUT-3264)', () => {
  beforeEach(() => mutate.mockClear())

  it('shows 0,034 unrounded and saves 4 decimals', () => {
    const field = open()
    expect(field).toHaveValue('0,034')
    fireEvent.change(field, { target: { value: '0,0345' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(mutate).toHaveBeenCalledWith({ orderId: 'order-1', itemId: 'item-1', updates: { unitCost: 0.0345 } }, expect.anything())
  })

  it('marks a 5th decimal while typing and keeps the field open without saving', () => {
    const field = open()
    fireEvent.change(field, { target: { value: '0,03456' } })
    expect(field).toHaveAccessibleDescription('Höchstens 4 Nachkommastellen')
    fireEvent.blur(field)
    expect(screen.getByRole('textbox')).toHaveValue('0,03456')
    expect(mutate).not.toHaveBeenCalled()
  })
})
