import { describe, expect, it } from 'vitest'
import type { UnbilledReceiptItem } from '@/api/types'
import { decisionBlock, deliveredUnbilledCount, missingByLine, toDifferenceChoices, type BillDifference } from './billed-goods'
import { groupReceiptSummaries } from './bill-utils'
import { addReceiptLines, toggleAwaitedReceiptLines } from './hooks/usePurchaseBillForm'
import type { BillLine } from './types'

const tax = { taxRate: 20, taxCode: 'DOMESTIC' as const }

function unbilled(id: string, pending: number, awaited: number): UnbilledReceiptItem {
  return {
    purchaseOrderItemId: id,
    purchaseOrderId: 'po-1',
    purchaseOrderNumber: 'PO-1',
    siteName: null,
    catalogItemId: `cat-${id}`,
    catalogItemName: `Part ${id}`,
    quantityReceived: pending,
    quantityInvoiced: 0,
    quantityPending: pending,
    quantityAwaited: awaited,
    lastUnitCost: 10,
    priceEstimated: false,
    deliveryNoteNumbers: [],
    quantityBilledElsewhere: 0,
    deliveries: [],
    unit: 'pcs',
  }
}

const line = (tempId: string, itemId: string, quantity: number): BillLine => ({
  tempId,
  source: 'receipt',
  purchaseOrderItemId: itemId,
  description: itemId,
  quantity,
  unitCost: 10,
  ...tax,
})

const difference: BillDifference = {
  purchaseOrderItemId: 'a',
  vehiclePurchaseId: null,
  description: 'Filter',
  shortageQuantity: '4',
  priceExcess: '2.00',
  goodsCanFollow: true,
}

describe('billed goods (AUT-4594)', () => {
  it('WHEN 10 are billed and 6 arrived THEN 4 are shown as not delivered, spread over the lines in order', () => {
    const missing = missingByLine([line('1', 'a', 5), line('2', 'a', 5)], [unbilled('a', 6, 4)])
    expect([...missing]).toEqual([['2', 4]])
  })

  it('WHEN nothing is known about the order line THEN nothing is claimed to be missing', () => {
    expect(missingByLine([line('1', 'a', 5)], []).size).toBe(0)
  })

  it('WHEN a choice is open THEN posting waits, and a wrong bill waits for its reason', () => {
    expect(decisionBlock([difference], {}, '')).toBe('choose')
    expect(decisionBlock([difference], { a: { shortage: 'GOODS_FOLLOW' } }, '')).toBe('choose')
    expect(decisionBlock([difference], { a: { shortage: 'GOODS_FOLLOW', price: 'ACCEPTED' } }, '')).toBeNull()
    expect(decisionBlock([difference], { a: { shortage: 'WRONG_BILL' } }, ' ')).toBe('reason')
    expect(decisionBlock([difference], { a: { price: 'WRONG_BILL' } }, 'never ordered')).toBeNull()
    expect(toDifferenceChoices([difference], { a: { shortage: 'COMPLAINT', price: 'ACCEPTED' } })).toEqual([
      { purchaseOrderItemId: 'a', shortageChoice: 'COMPLAINT', priceChoice: 'ACCEPTED' },
    ])
  })

  it('WHEN two cars are billed above and below their price THEN each is answered for itself and named in its choice (AUT-4881)', () => {
    const car = (id: string, priceExcess: string): BillDifference => ({
      ...difference,
      purchaseOrderItemId: null,
      vehiclePurchaseId: id,
      shortageQuantity: '0.00',
      priceExcess,
      goodsCanFollow: false,
    })
    const cars = [car('golf', '2.00'), car('polo', '-500.00')]
    expect(decisionBlock(cars, { golf: { price: 'ACCEPTED' } }, '')).toBe('choose')
    expect(toDifferenceChoices(cars, { golf: { price: 'ACCEPTED' }, polo: { price: 'COMPLAINT' } })).toEqual([
      { vehiclePurchaseId: 'golf', priceChoice: 'ACCEPTED' },
      { vehiclePurchaseId: 'polo', priceChoice: 'COMPLAINT' },
    ])
  })

  it('WHEN nothing of an order arrived yet THEN its ordered quantities are taken into the bill', () => {
    const lines = addReceiptLines([], 'po-1', [unbilled('a', 0, 10)], tax)
    expect(lines.map((entry) => entry.quantity)).toEqual([10])
    expect(groupReceiptSummaries([unbilled('a', 0, 10)])[0]).toMatchObject({ lineCount: 0, awaitedLineCount: 1 })
  })

  it('WHEN part of an order arrived THEN only that is taken, and the rest only when asked', () => {
    const items = [unbilled('a', 6, 4), unbilled('b', 0, 2)]
    const delivered = addReceiptLines([], 'po-1', items, tax)
    expect(delivered.map((entry) => [entry.purchaseOrderItemId, entry.quantity])).toEqual([['a', 6]])

    const all = toggleAwaitedReceiptLines(delivered, 'po-1', items, tax, true)
    expect(all.map((entry) => [entry.purchaseOrderItemId, entry.quantity])).toEqual([['a', 6], ['b', 2]])
    expect(toggleAwaitedReceiptLines(all, 'po-1', items, tax, false)).toEqual(delivered)
  })
})

describe('deliveredUnbilledCount', () => {
  it('WHEN an order line is only awaited THEN the order does not offer it as received and unbilled', () => {
    expect(deliveredUnbilledCount([unbilled('a', 2, 0), unbilled('b', 0, 10)], 'PO-1')).toBe(1)
    expect(deliveredUnbilledCount([unbilled('b', 0, 10)], 'PO-1')).toBe(0)
  })
})
