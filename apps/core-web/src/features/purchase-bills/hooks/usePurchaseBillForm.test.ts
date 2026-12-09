import { describe, expect, it } from 'vitest'
import { addOrMergeStagedItem, addReceiptLines, validatePurchaseBillForm } from './usePurchaseBillForm'
import type { BillLine } from '../types'

const staged = (unitCost: number) => ({ id: 'cat-oil', sku: 'OF-1007-MAH', name: 'Oil Filter', unitCost })

describe('addOrMergeStagedItem (AUT-1523)', () => {
  it('starts a new manual line at the staged purchase cost', () => {
    const [line] = addOrMergeStagedItem([], staged(17), 1)
    expect(line).toMatchObject({ source: 'manual', catalogItemId: 'cat-oil', quantity: 1, unitCost: 17 })
  })

  it('leaves the cost at 0 (empty) when the purchase cost is unknown', () => {
    const [line] = addOrMergeStagedItem([], staged(0), 1)
    expect(line.unitCost).toBe(0)
  })

  it('keeps an already entered cost when the same item is added again', () => {
    const [first] = addOrMergeStagedItem([], staged(17), 1)
    const typed: BillLine[] = [{ ...first, unitCost: 15.5 }]
    const [merged] = addOrMergeStagedItem(typed, staged(17), 2)
    expect(merged).toMatchObject({ quantity: 3, unitCost: 15.5 })
  })

  it('fills in a still-missing cost when the same item is added again', () => {
    const [first] = addOrMergeStagedItem([], staged(0), 1)
    const [merged] = addOrMergeStagedItem([first], staged(17), 1)
    expect(merged.unitCost).toBe(17)
  })
})

describe('validatePurchaseBillForm unit cost', () => {
  it('blocks saving while a manual line has no purchase cost', () => {
    expect(validatePurchaseBillForm('v', 'INV-1', 1, true)).toEqual({
      valid: false,
      errorKey: 'purchaseBills.form.unitCostRequired',
    })
    expect(validatePurchaseBillForm('v', 'INV-1', 1, false)).toEqual({ valid: true })
  })
})

describe('validatePurchaseBillForm due date (AUT-1542)', () => {
  it('rejects a due date before the bill date', () => {
    expect(
      validatePurchaseBillForm('v', 'INV-1', 1, false, { invoiceDate: '2026-12-06', dueDate: '2025-01-01' }),
    ).toEqual({ valid: false, errorKey: 'purchaseBills.form.dueBeforeInvoiceDate' })
  })

  it('accepts a due date on or after the bill date', () => {
    const same = { invoiceDate: '2026-12-06', dueDate: '2026-12-06' }
    expect(validatePurchaseBillForm('v', 'INV-1', 1, false, same)).toEqual({ valid: true })
  })

  it('rejects a number of only spaces', () => {
    expect(validatePurchaseBillForm('v', '   ', 1).errorKey).toBe(
      'purchaseBills.form.vendorInvoiceNumberRequired',
    )
  })
})

describe('addReceiptLines order price (AUT-1535)', () => {
  it('keeps the order unit cost next to the editable invoice cost', () => {
    const [line] = addReceiptLines([], 'po-1', [
      {
        purchaseOrderId: 'po-1',
        purchaseOrderNumber: 'PO-2026-0002',
        catalogItemId: 'cat-1',
        purchaseOrderItemId: 'poi-1',
        catalogItemName: 'Oil Filter',
        quantityPending: 4,
        lastUnitCost: 17,
      },
    ])
    expect(line).toMatchObject({ unitCost: 17, orderUnitCost: 17 })
  })
})
