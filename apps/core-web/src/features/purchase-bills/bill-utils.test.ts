// @vitest-environment node
import { describe, expect, it } from 'vitest'
import TOTALS_CONTRACT from '../../../../core-api/src/purchase/purchase-bill-totals.contract.json'
import type { PurchaseInvoiceLine, UnbilledReceiptItem } from '@/api/types'
import {
  billMatchAmount,
  calculateTotalDifference,
  formatDocumentTotalInput,
  parseDocumentTotal,
  appendFreeTextLine,
  applyBillLineUpdates,
  buildInvoiceItems,
  hasMissingUnitCost,
  isDueBeforeInvoiceDate,
  purchaseCostOf,
  summarizeReceiptInBill,
  receiptQuantityUnit,
  getBillLineLimitError,
  serverBillTotals,
  billTotals,
  localBillTotals,
  lineNetAmount,
  groupReceiptSummaries,
  mapInvoiceLinesToBillLines,
  parseNumber,
  taxCodeUpdates,
  AT_TAX_POLICY,
  taxDefaultsForVendor,
  taxRateOptions,
  toLocalDateIsoString,
  hasUnreadableAmount,
  isUnitCostRequired,
  isUnreadableAmount,
  unitCostInputValue,
  unitCostUpdates,
} from './bill-utils'
import type { BillLine } from './types'

const manualLine: BillLine = {
  tempId: 'line-1',
  source: 'manual',
  description: 'Part A',
  quantity: 1,
  unitCost: 100,
  taxRate: 20,
  taxCode: 'DOMESTIC',
}

describe('parseNumber', () => {
  it('parses a finite number', () => {
    expect(parseNumber('12.5')).toBe(12.5)
  })

  it('returns the fallback for non-numeric input', () => {
    expect(parseNumber('abc', 7)).toBe(7)
  })
})

describe('parseDocumentTotal', () => {
  it.each([
    ['140', 140],
    [' 140,00 ', 140],
    ['133.2', 133.2],
    ['0', 0],
    ['', null],
    ['abc', null],
    ['-5', null],
  ])('parses %j as %j', (input, expected) => {
    expect(parseDocumentTotal(input)).toBe(expected)
  })
})

describe('formatDocumentTotalInput', () => {
  it.each([
    ['133.20', '133,20'],
    ['140.00', '140,00'],
    ['1234.5', '1234,50'],
    [null, ''],
    [undefined, ''],
  ])('formats %j as %j', (stored, expected) => {
    expect(formatDocumentTotalInput(stored)).toBe(expected)
  })

  it('round-trips through parseDocumentTotal', () => {
    expect(parseDocumentTotal(formatDocumentTotalInput('133.20'))).toBe(133.2)
  })
})

describe('calculateTotalDifference', () => {
  it('is null while no document total is entered', () => {
    expect(calculateTotalDifference('', 133.2)).toBeNull()
  })

  it('is the document total minus the calculated total in cents', () => {
    expect(calculateTotalDifference('140', 133.2)).toBe(6.8)
  })

  it('is exactly zero when both match despite float noise', () => {
    expect(calculateTotalDifference('133,20', 111 + 111 * 0.2)).toBe(0)
  })
})

describe('toLocalDateIsoString', () => {
  it('passes a date-only string on unchanged (no time zone shift)', () => {
    expect(toLocalDateIsoString('2026-03-29')).toBe('2026-03-29')
  })

  it('falls back to today as a date-only string when the input is invalid', () => {
    const today = new Date()
    const expected = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    expect(toLocalDateIsoString('not-a-date')).toBe(expected)
  })
})

describe('lineNetAmount (AUT-2570)', () => {
  it('is quantity x unit cost in cents and ignores the tax rate', () => {
    expect(lineNetAmount({ ...manualLine, taxRate: 20, taxCode: 'DOMESTIC' })).toBe(100)
    expect(lineNetAmount({ ...manualLine, taxRate: 20, taxCode: 'INTRA_COMMUNITY' })).toBe(100)
    expect(lineNetAmount({ ...manualLine, quantity: 3, unitCost: 0.1 })).toBe(0.3)
  })
})

/** AUT-3273: the same file the server spec reads (`purchase-bill-totals.contract.spec.ts`). */
describe('localBillTotals (same cases as the server)', () => {
  it.each(TOTALS_CONTRACT)('$name', ({ lines, subtotal, taxTotal, grandTotal }) => {
    const billLines = lines.map((line, index) => ({
      tempId: `line-${index}`,
      source: 'manual' as const,
      description: 'Position',
      quantity: line.quantity,
      unitCost: line.unitPrice,
      taxRate: line.taxRate,
      taxCode: line.taxCode as BillLine['taxCode'],
    }))
    expect(localBillTotals(billLines)).toEqual({ subtotal, taxTotal, grandTotal })
  })
})

describe('billTotals (AUT-3273)', () => {
  const typed: BillLine = {
    tempId: 'a', source: 'manual', description: 'Position', quantity: 2, unitCost: 40, taxRate: 20, taxCode: 'DOMESTIC',
  }
  const saved = {
    total_amount: '96.01',
    lines: [{ id: 'a', quantity: '2', unit_price: '40.00', tax_rate: '20' } as unknown as PurchaseInvoiceLine],
  }

  it('WHEN a new bill has lines THEN the browser computes, without lines there is nothing to show', () => {
    expect(billTotals(undefined, [typed])).toEqual({ subtotal: 80, taxTotal: 16, grandTotal: 96 })
    expect(billTotals(undefined, [])).toBeNull()
  })

  it('WHEN the server stored the amounts on screen THEN its totals replace the browser ones', () => {
    expect(billTotals(saved, [typed])?.grandTotal).toBe(96.01)
  })

  it('WHEN a line changed since the last save THEN the browser computes again', () => {
    expect(billTotals(saved, [{ ...typed, quantity: 3 }])?.grandTotal).toBe(144)
    expect(billTotals(saved, [{ ...typed, taxRate: 10 }])?.grandTotal).toBe(88)
    expect(billTotals(saved, [])).toBeNull()
  })

  it.each([
    ['a missing price', { unitCost: 0 }],
    ['an unreadable price', { unitCost: 0, unitCostText: '12,3x' }],
    ['an unreadable quantity', { quantity: 0, quantityText: '1x' }],
  ])('WHEN a line has %s THEN the saved totals stay and a new bill shows none', (_case, broken) => {
    expect(billTotals(saved, [{ ...typed, ...broken }])?.grandTotal).toBe(96.01)
    expect(billTotals(undefined, [{ ...typed, ...broken }])).toBeNull()
  })
})

describe('serverBillTotals', () => {
  const lines = [{ quantity: '1', unit_price: '100' }]

  it.each([
    ['DOMESTIC 20 %', '120.00', { subtotal: 100, taxTotal: 20, grandTotal: 120 }],
    ['intra-community, reverse charge or third country at 0 %', '100.00', { subtotal: 100, taxTotal: 0, grandTotal: 100 }],
  ])('shows the server total for %s', (_label, total, expected) => {
    expect(serverBillTotals({ total_amount: total, lines })).toEqual(expected)
  })

  it('has no totals before the server returned one', () => {
    expect(serverBillTotals(undefined)).toBeNull()
    expect(serverBillTotals({ lines })).toBeNull()
  })
})

describe('groupReceiptSummaries', () => {
  it('groups unbilled items by purchase order and sorts by number', () => {
    const items: UnbilledReceiptItem[] = [
      {
        purchaseOrderItemId: 'poi-2',
        purchaseOrderId: 'po-b',
        purchaseOrderNumber: 'PO-2',
        siteName: null,
        catalogItemId: 'cat-2',
        catalogItemName: 'Filter',
        quantityReceived: 2,
        quantityInvoiced: 0,
        quantityPending: 2,
        quantityAwaited: 0,
        lastUnitCost: 10,
        unit: 'pcs',
        priceEstimated: false,
        deliveryNoteNumbers: [],
        quantityBilledElsewhere: 0,
        deliveries: [],
      },
      {
        purchaseOrderItemId: 'poi-1',
        purchaseOrderId: 'po-a',
        purchaseOrderNumber: 'PO-1',
        siteName: null,
        catalogItemId: 'cat-1',
        catalogItemName: 'Oil',
        quantityReceived: 1,
        quantityInvoiced: 0,
        quantityPending: 1,
        quantityAwaited: 0,
        lastUnitCost: 5,
        unit: 'l',
        priceEstimated: false,
        deliveryNoteNumbers: [],
        quantityBilledElsewhere: 0,
        deliveries: [],
      },
      {
        purchaseOrderItemId: 'poi-3',
        purchaseOrderId: 'po-a',
        purchaseOrderNumber: 'PO-1',
        siteName: null,
        catalogItemId: 'cat-3',
        catalogItemName: 'Gasket',
        quantityReceived: 3,
        quantityInvoiced: 1,
        quantityPending: 2,
        quantityAwaited: 0,
        lastUnitCost: 4,
        unit: 'pcs',
        priceEstimated: false,
        deliveryNoteNumbers: [],
        quantityBilledElsewhere: 0,
        deliveries: [],
      },
    ]

    expect(groupReceiptSummaries(items)).toEqual([
      {
        id: 'po-a',
        number: 'PO-1',
        siteName: null,
        lineCount: 2,
        pendingQuantity: 3,
        pendingAmount: 13,
        units: ['l', 'pcs'],
        deliveryNoteNumbers: [],
        deliveryDates: [],
        hasUndatedGoods: true,
        hasOffer: true,
        priceEstimated: false,
      },
      {
        id: 'po-b',
        number: 'PO-2',
        siteName: null,
        lineCount: 1,
        pendingQuantity: 2,
        pendingAmount: 20,
        units: ['pcs'],
        deliveryNoteNumbers: [],
        deliveryDates: [],
        hasUndatedGoods: true,
        hasOffer: true,
        priceEstimated: false,
      },
    ])
  })
})

describe('mapInvoiceLinesToBillLines', () => {
  it('maps persisted invoice lines onto editor rows', () => {
    const mapped = mapInvoiceLinesToBillLines([
      {
        id: 'line-1',
        purchase_invoice_id: 'bill-1',
        purchase_order_item_id: 'poi-1',
        purchase_order_item: {
          id: 'poi-1',
          purchase_order_id: 'po-1',
          unit_cost: '45.50',
          purchase_order: { id: 'po-1', order_number: 'PO-1' },
        },
        description: 'Part A',
        quantity: '2',
        unit_price: '50',
        tax_rate: 20,
        tax_code: 'DOMESTIC',
        line_total: '120',
      },
    ])

    expect(mapped).toEqual([
      {
        tempId: 'line-1',
        source: 'receipt',
        receiptId: 'po-1',
        receiptNumber: 'PO-1',
        purchaseOrderItemId: 'poi-1',
        description: 'Part A',
        quantity: 2,
        unitCost: 50,
        orderUnitCost: 45.5,
        taxRate: 20,
        taxCode: 'DOMESTIC',
      },
    ])
  })

  it('converts a Decimal string tax rate from the API to a number', () => {
    const mapped = mapInvoiceLinesToBillLines([
      {
        id: 'line-3',
        purchase_invoice_id: 'bill-1',
        description: 'Oil filter',
        quantity: '6.00',
        unit_price: '18.50',
        tax_rate: '20' as unknown as number,
        tax_code: 'DOMESTIC',
        line_total: '111',
      },
    ])

    expect(mapped[0]?.taxRate).toBe(20)
  })

  it('keeps a chosen 7% when the line switches between IG and § 13b (AUT-2885)', () => {
    expect(taxCodeUpdates('REVERSE_CHARGE', 7).exportTaxRate).toBe(7)
    expect(taxCodeUpdates('INTRA_COMMUNITY').exportTaxRate).toBe(19)
  })

  it('keeps a stored 7% export rate that the API sends as a string (AUT-2885)', () => {
    const mapped = mapInvoiceLinesToBillLines([
      {
        id: 'line-4',
        purchase_invoice_id: 'bill-1',
        description: 'Manual',
        quantity: '1',
        unit_price: '10',
        tax_rate: 0,
        tax_code: 'INTRA_COMMUNITY',
        export_tax_rate: '7' as unknown as number,
        line_total: '10',
      },
    ])

    expect(mapped[0]?.exportTaxRate).toBe(7)
    expect(buildInvoiceItems(mapped)[0]?.exportTaxRate).toBe(7)
  })

  it('marks lines without a purchase order item as manual', () => {
    const mapped = mapInvoiceLinesToBillLines([
      {
        id: 'line-2',
        purchase_invoice_id: 'bill-1',
        description: 'Shop supply',
        quantity: '1',
        unit_price: '10',
        tax_rate: 0,
        tax_code: 'DOMESTIC',
        line_total: '10',
      },
    ])

    expect(mapped[0]?.source).toBe('manual')
    expect(mapped[0]?.purchaseOrderItemId).toBeUndefined()
  })
})

describe('lines of an e-invoice (AUT-4302)', () => {
  const line = {
    id: 'line-1',
    description: 'Ölfilter',
    quantity: '1',
    unit_price: '0',
    tax_rate: '20',
    tax_code: 'DOMESTIC',
    e_invoice_line_no: 3,
    assignment_open: true,
  } as unknown as Parameters<typeof mapInvoiceLinesToBillLines>[0][number]

  it('keep their number and their open decision through a save', () => {
    const [mapped] = mapInvoiceLinesToBillLines([line])
    expect(mapped).toMatchObject({ eInvoiceLineNo: 3, assignmentOpen: true })
    expect(buildInvoiceItems([mapped])[0]).toMatchObject({ eInvoiceLineNo: 3, assignmentOpen: true })
    expect(buildInvoiceItems([{ ...mapped, assignmentOpen: false }])[0]).toMatchObject({ assignmentOpen: false })
  })

  it('need no typed price: the file may say 0', () => {
    expect(isUnitCostRequired({ source: 'manual', eInvoiceLineNo: 3 })).toBe(false)
    expect(isUnitCostRequired({ source: 'manual' })).toBe(true)
  })
})

describe('buildInvoiceItems', () => {
  it('trims descriptions and maps editor fields onto the API payload', () => {
    expect(
      buildInvoiceItems([
        {
          ...manualLine,
          purchaseOrderItemId: 'poi-1',
          description: '  Part A  ',
        },
      ]),
    ).toEqual([
      {
        purchaseOrderItemId: 'poi-1',
        description: 'Part A',
        quantity: 1,
        unitPrice: 100,
        taxRate: 20,
        taxCode: 'DOMESTIC',
      },
    ])
  })

  it('sends only numbers even if a string slipped into the line', () => {
    const [item] = buildInvoiceItems([
      {
        ...manualLine,
        quantity: '6' as unknown as number,
        unitCost: '18.5' as unknown as number,
        taxRate: '20' as unknown as number,
      },
    ])

    expect(item).toMatchObject({ quantity: 6, unitPrice: 18.5, taxRate: 20 })
  })
})

describe('applyBillLineUpdates', () => {
  it('keeps a negative quantity but no negative unit cost or tax rate (AUT-3263)', () => {
    const next = applyBillLineUpdates(manualLine, {
      quantity: -1,
      unitCost: -4,
      taxRate: -3,
    })
    expect(next).toMatchObject({ quantity: -1, unitCost: 0, taxRate: 0 })
  })
})

describe('appendFreeTextLine', () => {
  it('adds a manual line without article ids (qty 1, default VAT)', () => {
    const next = appendFreeTextLine([manualLine], '  Fracht ', taxDefaultsForVendor(null))
    expect(next).toHaveLength(2)
    expect(next[1]).toMatchObject({
      source: 'manual',
      description: 'Fracht',
      quantity: 1,
      unitCost: 0,
      taxRate: 20,
    })
    expect(next[1]?.catalogItemId).toBeUndefined()
    expect(next[1]?.purchaseOrderItemId).toBeUndefined()
    expect(buildInvoiceItems(next)[1]).toMatchObject({ description: 'Fracht', quantity: 1 })
  })

  it('ignores blank text', () => {
    const lines = [manualLine]
    expect(appendFreeTextLine(lines, '   ', taxDefaultsForVendor(null))).toBe(lines)
  })
})

describe('purchaseCostOf', () => {
  it('uses the purchase cost, never the retail price', () => {
    expect(purchaseCostOf({ cost_price: 17 })).toBe(17)
  })

  it('returns 0 when the purchase cost is unknown', () => {
    expect(purchaseCostOf({ cost_price: null })).toBe(0)
    expect(purchaseCostOf({})).toBe(0)
    expect(purchaseCostOf({ cost_price: 0 })).toBe(0)
  })
})

describe('hasMissingUnitCost', () => {
  it('flags manual lines and receipt lines without an order price when no cost is typed', () => {
    expect(hasMissingUnitCost([{ ...manualLine, unitCost: 0 }])).toBe(true)
    expect(hasMissingUnitCost([{ ...manualLine, unitCost: 17 }])).toBe(false)
    expect(hasMissingUnitCost([{ ...manualLine, source: 'receipt', unitCost: 0, orderUnitCost: 0 }])).toBe(false)
    expect(hasMissingUnitCost([{ ...manualLine, source: 'receipt', unitCost: 0 }])).toBe(true)
  })
})

describe('tax rate and tax code (AUT-1536)', () => {
  it('offers only the Austrian rates and keeps a legacy rate visible', () => {
    expect(taxRateOptions(20)).toEqual([20, 13, 10, 0])
    expect(taxRateOptions(19)).toEqual([20, 13, 10, 0, 19])
  })

  it('offers the German rates 19, 7 and 0 for a German entity (AUT-2883)', () => {
    expect(taxRateOptions(19, 'DOMESTIC', [19, 7, 0])).toEqual([19, 7, 0])
    expect(taxRateOptions(20, 'DOMESTIC', [19, 7, 0])).toEqual([19, 7, 0, 20])
  })

  it.each(['INTRA_COMMUNITY', 'REVERSE_CHARGE', 'THIRD_COUNTRY'] as const)(
    'offers only 0 % for %s and keeps a legacy rate visible (AUT-2570)',
    (code) => {
      expect(taxRateOptions(0, code)).toEqual([0])
      expect(taxRateOptions(20, code)).toEqual([0, 20])
    },
  )

  it('sets the rate to 0 for non-domestic codes and leaves it for domestic', () => {
    expect(taxCodeUpdates('REVERSE_CHARGE')).toEqual({
      taxCode: 'REVERSE_CHARGE',
      taxRate: 0,
      exportTaxRate: 19,
    })
    expect(taxCodeUpdates('THIRD_COUNTRY')).toEqual({
      taxCode: 'THIRD_COUNTRY',
      taxRate: 0,
      exportTaxRate: null,
    })
    expect(taxCodeUpdates('DOMESTIC')).toEqual({
      taxCode: 'DOMESTIC',
      exportTaxRate: null,
    })
  })

  it('sends the tax code in the invoice payload', () => {
    const [item] = buildInvoiceItems([{ ...manualLine, taxCode: 'INTRA_COMMUNITY', taxRate: 0 }])
    expect(item).toMatchObject({ taxRate: 0, taxCode: 'INTRA_COMMUNITY' })
  })
})

describe('taxDefaultsForVendor (AUT-1536)', () => {
  it.each([
    [undefined, undefined, 20, 'DOMESTIC'],
    ['', null, 20, 'DOMESTIC'],
    ['AT', 'ATU12345678', 20, 'DOMESTIC'],
    ['de', 'DE123456789', 0, 'INTRA_COMMUNITY'],
    ['DE', null, 20, 'DOMESTIC'],
    ['CH', 'CHE-123.456.789', 0, 'THIRD_COUNTRY'],
    ['US', null, 0, 'THIRD_COUNTRY'],
  ])('country %s / VAT ID %s gives %s %% and %s', (country, vatId, taxRate, taxCode) => {
    expect(taxDefaultsForVendor({ address_country: country, vat_id: vatId })).toEqual({ taxRate, taxCode })
  })

  it('AUT-2883: German entity preselects 19 % for a German or unknown vendor, 0 % intra-community for an Austrian one with VAT ID', () => {
    const de = { country: 'DE', allowedRates: [19, 7, 0], defaultRate: 19 } as const
    expect(taxDefaultsForVendor({ address_country: 'DE', vat_id: 'DE123456789' }, de)).toEqual({
      taxRate: 19,
      taxCode: 'DOMESTIC',
    })
    expect(taxDefaultsForVendor(null, de)).toEqual({ taxRate: 19, taxCode: 'DOMESTIC' })
    expect(taxDefaultsForVendor({ address_country: 'AT', vat_id: 'ATU12345678' }, de)).toEqual({
      taxRate: 0,
      taxCode: 'INTRA_COMMUNITY',
    })
    expect(taxDefaultsForVendor({ address_country: 'US' }, de)).toEqual({ taxRate: 0, taxCode: 'THIRD_COUNTRY' })
  })

  it('uses the Austrian policy until the site policy has loaded', () => {
    expect(taxDefaultsForVendor(null, AT_TAX_POLICY)).toEqual({ taxRate: 20, taxCode: 'DOMESTIC' })
  })

  it('falls back to domestic without a vendor', () => {
    expect(taxDefaultsForVendor(null)).toEqual({ taxRate: 20, taxCode: 'DOMESTIC' })
  })

  it('applies the supplier defaults to a new free-text line', () => {
    const [line] = appendFreeTextLine([], 'Fracht', { taxRate: 0, taxCode: 'INTRA_COMMUNITY' })
    expect(line).toMatchObject({ taxRate: 0, taxCode: 'INTRA_COMMUNITY' })
  })
})

describe('isDueBeforeInvoiceDate', () => {
  it('is true only when both dates are set and due is earlier', () => {
    expect(isDueBeforeInvoiceDate('2026-12-06', '2025-01-01')).toBe(true)
    expect(isDueBeforeInvoiceDate('2026-12-06', '2026-12-06')).toBe(false)
    expect(isDueBeforeInvoiceDate('', '2025-01-01')).toBe(false)
  })
})

describe('getBillLineLimitError', () => {
  it('accepts a normal line', () => {
    expect(getBillLineLimitError({ ...manualLine, quantity: 10, unitCost: 17 })).toBeNull()
  })

  it('flags a too large quantity, price and line total', () => {
    expect(getBillLineLimitError({ ...manualLine, quantity: 100000000 })).toEqual({ key: 'qty', max: 99999 })
    expect(getBillLineLimitError({ ...manualLine, quantity: -100000000 })).toEqual({ key: 'qty', max: 99999 })
    expect(getBillLineLimitError({ ...manualLine, quantity: 1, unitCost: -100000 })?.key).toBe('unitCost')
    expect(getBillLineLimitError({ ...manualLine, quantity: 1, unitCost: 100000 })).toEqual({
      key: 'unitCost',
      max: 99999.99,
    })
    expect(getBillLineLimitError({ ...manualLine, quantity: 99999, unitCost: 5000, taxRate: 20 })?.key).toBe('total')
  })
})

describe('receiptQuantityUnit', () => {
  it('returns the unit only when all units agree', () => {
    expect(receiptQuantityUnit(['l'])).toBe('l')
    expect(receiptQuantityUnit(['l', 'pcs'])).toBeNull()
    expect(receiptQuantityUnit([])).toBeNull()
  })
})

describe('summarizeReceiptInBill', () => {
  const line = (receiptId: string | undefined, quantity: number, unitCost: number): BillLine =>
    ({ tempId: `${receiptId}-${quantity}`, source: 'receipt', receiptId, purchaseOrderItemId: `poi-${receiptId}-${quantity}`, description: 'x', quantity, unitCost, taxRate: 20, taxCode: 'DOMESTIC' }) as BillLine

  it('sums quantity, amount and lines of the given receipt only', () => {
    const lines = [line('po-1', 6, 17), line('po-1', 2, 5), line('po-2', 9, 1)]
    const units = new Map([['poi-po-1-6', 'l'], ['poi-po-1-2', 'l']])
    expect(summarizeReceiptInBill(lines, 'po-1', units)).toEqual({ lineCount: 2, quantity: 8, amount: 112, units: ['l'] })
  })

  it('reports every unit of a mixed receipt so no quantity is summed across units', () => {
    const lines = [line('po-1', 20, 5), line('po-1', 6, 17)]
    const units = new Map([['poi-po-1-20', 'l'], ['poi-po-1-6', 'pcs']])
    expect(summarizeReceiptInBill(lines, 'po-1', units).units).toEqual(['l', 'pcs'])
  })

  it('returns zeros when the receipt is not in the bill', () => {
    expect(summarizeReceiptInBill([], 'po-1', new Map())).toEqual({ lineCount: 0, quantity: 0, amount: 0, units: [] })
  })
})

describe('billMatchAmount (AUT-3253)', () => {
  const line = { quantity: 3, unitCost: 0.29, taxRate: 20, taxCode: 'DOMESTIC' } as BillLine

  it('takes the typed paper total first', () => {
    expect(billMatchAmount('99,90', [line])).toBe(99.9)
  })

  it('else sums the lines with VAT rounded per line, none for non-domestic codes', () => {
    expect(billMatchAmount('', [line, { ...line, taxCode: 'REVERSE_CHARGE' }])).toBe(1.91)
  })

  it('is null without any amount', () => {
    expect(billMatchAmount('', [])).toBeNull()
  })
})

describe('amount input (AUT-3252)', () => {
  it.each([['1.234,56', 1234.56], ['1234,56', 1234.56], ['3.000', 3000], ['2.500', 2500], ['1.028,80', 1028.8]])(
    'reads document total and unit cost %j as %d',
    (text, value) => {
      expect(parseDocumentTotal(text)).toBe(value)
      expect(unitCostUpdates(text)).toEqual({ unitCostText: text, unitCost: value })
    },
  )

  it('tells an unreadable amount from an empty field', () => {
    expect(isUnreadableAmount('12,3x')).toBe(true)
    expect(isUnreadableAmount('-5')).toBe(true)
    expect(isUnreadableAmount('  ')).toBe(false)
    expect(isUnreadableAmount(undefined)).toBe(false)
    expect(parseDocumentTotal('12,3x')).toBeNull()
  })

  it('flags an unreadable document total or unit cost', () => {
    expect(hasUnreadableAmount('', [manualLine])).toBe(false)
    expect(hasUnreadableAmount('abc', [manualLine])).toBe(true)
    expect(hasUnreadableAmount('', [{ ...manualLine, ...unitCostUpdates('1,2,3') }])).toBe(true)
  })

  it('shows the typed text, else the stored value, and leaves a missing required price empty', () => {
    expect(unitCostInputValue({ ...manualLine, unitCostText: '2.500' })).toBe('2.500')
    expect(unitCostInputValue({ ...manualLine, unitCost: 17 })).toBe('17')
    expect(unitCostInputValue({ ...manualLine, unitCost: 0 })).toBe('')
  })
})

describe('groupReceiptSummaries delivery notes (AUT-4595)', () => {
  const line = (purchaseOrderItemId: string, deliveryNoteNumbers: string[]): UnbilledReceiptItem => ({
    purchaseOrderItemId,
    purchaseOrderId: 'po-a',
    purchaseOrderNumber: 'PO-1',
    siteName: null,
    quantityAwaited: 0,
    catalogItemId: `cat-${purchaseOrderItemId}`,
    catalogItemName: 'Hose',
    quantityReceived: 1,
    quantityInvoiced: 0,
    quantityPending: 1,
    lastUnitCost: 5,
    unit: 'pcs',
    priceEstimated: false,
    deliveryNoteNumbers,
    quantityBilledElsewhere: 0,
    deliveries: deliveryNoteNumbers.map((deliveryNoteNumber, index) => ({
      receivedOn: `2026-12-0${index + 1}`,
      deliveryNoteNumber,
      quantity: 1 / deliveryNoteNumbers.length,
    })),
  })

  it('collects the delivery notes of all lines of an order once', () => {
    const [summary] = groupReceiptSummaries([line('1', ['LS-A']), line('2', ['LS-B', 'LS-A'])])
    expect(summary.deliveryNoteNumbers).toEqual(['LS-A', 'LS-B'])
  })

  it('WHEN a day is chosen THEN notes and days are those of the deliveries up to it (AUT-4880)', () => {
    const items = [line('1', ['LS-A']), line('2', ['LS-B', 'LS-A'])]

    expect(groupReceiptSummaries(items, '2026-12-01')[0]).toMatchObject({
      lineCount: 2,
      pendingQuantity: 1.5,
      deliveryNoteNumbers: ['LS-A', 'LS-B'],
      deliveryDates: ['2026-12-01'],
    })
    expect(groupReceiptSummaries(items, '2026-11-30')[0]).toMatchObject({ lineCount: 0, hasOffer: false, deliveryNoteNumbers: [] })
  })
})
