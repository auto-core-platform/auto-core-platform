import { describe, it, expect } from 'vitest'
import type { InvoiceItem, WorkshopTask, WorkshopTaskLineItem } from '@/api/types'
import {
  buildBillableCheckoutLineRows,
  computeCheckoutInvoiceTaxTotal,
  findInvoiceItemForWorkshopLine,
  resolveCheckoutLineTaxRate,
} from './workshop-checkout-billing'

const laborLine = (
  id: string,
  unitPrice = 90,
): WorkshopTaskLineItem => ({
  id,
  type: 'LABOR',
  itemNo: 'LAB-1',
  description: 'Labor',
  qty: 1,
  unitPrice,
})

const partLine = (
  id: string,
  partExecutionStatus?: WorkshopTaskLineItem['partExecutionStatus'],
): WorkshopTaskLineItem => ({
  id,
  type: 'PART',
  itemNo: 'P-1',
  description: 'Part',
  qty: 1,
  unitPrice: 50,
  ...(partExecutionStatus ? { partExecutionStatus } : {}),
})

describe('workshop-checkout-billing', () => {
  describe('computeCheckoutInvoiceTaxTotal', () => {
    it('rounds summed unrounded line tax once (invoice total_tax parity)', () => {
      expect(
        computeCheckoutInvoiceTaxTotal([
          { lineNet: 10.02, taxRatePercent: 20 },
          { lineNet: 10.02, taxRatePercent: 20 },
        ]),
      ).toBe(4.01)
    })

    it('computes 20% VAT for a single line', () => {
      expect(computeCheckoutInvoiceTaxTotal([{ lineNet: 90, taxRatePercent: 20 }])).toBe(18)
    })
  })

  describe('resolveCheckoutLineTaxRate', () => {
    const germanRates = { PART: '19.00', LABOR: '7.00', FEE: '19.00' }

    it('prefers the invoice line, then the order line, then the server rate of the line type', () => {
      const invoiceLine = { tax_rate: 7 } as InvoiceItem
      expect(resolveCheckoutLineTaxRate(invoiceLine, 19, 'PART', germanRates)).toBe(7)
      expect(resolveCheckoutLineTaxRate(undefined, 0, 'PART', germanRates)).toBe(0)
      expect(resolveCheckoutLineTaxRate(undefined, undefined, 'LABOR', germanRates)).toBe(7)
    })

    it('shows the German rate of an order line without any invoice', () => {
      expect(resolveCheckoutLineTaxRate(undefined, 19, 'PART', undefined)).toBe(19)
    })

    it('has no rate while nothing states one, and no VAT total then', () => {
      expect(resolveCheckoutLineTaxRate(undefined, undefined, 'PART', undefined)).toBeNaN()
      expect(computeCheckoutInvoiceTaxTotal([{ lineNet: 100, taxRatePercent: Number.NaN }])).toBeNaN()
    })
  })

  describe('buildBillableCheckoutLineRows', () => {
    it('omits cancelled part lines', () => {
      const tasks = [
        {
          id: 'task-1',
          title: 'T',
          lineItemsVersion: 0,
          status: 'DONE' as const,
          done: true,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
          lineItems: [partLine('p-cancel', 'CANCELLED'), laborLine('l-1')],
        },
      ] as WorkshopTask[]
      const rows = buildBillableCheckoutLineRows(tasks)
      expect(rows).toHaveLength(1)
      expect(rows[0].lineItem.id).toBe('l-1')
    })
  })

  describe('line order (AUT-1934)', () => {
    it('keeps the API capture order instead of sorting by id', () => {
      const tasks = [
        {
          id: 'task-1',
          title: 'T',
          lineItemsVersion: 0,
          status: 'DONE' as const,
          done: true,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
          lineItems: [laborLine('c-brk-003'), laborLine('a-bp-1026-hel'), laborLine('b-brk-004')],
        },
      ] as WorkshopTask[]
      expect(buildBillableCheckoutLineRows(tasks).map((row) => row.lineItem.id)).toEqual([
        'c-brk-003',
        'a-bp-1026-hel',
        'b-brk-004',
      ])
    })
  })

  describe('findInvoiceItemForWorkshopLine', () => {
    it('matches by workshop_task_line_item_id when invoice ids differ', () => {
      const invoiceItems = [
        {
          id: 'draft-line-aaa',
          workshop_task_line_item_id: 'workshop-line-111',
          description: 'Labor',
          quantity: '1',
          unit_price: '90',
          tax_rate: 20,
        },
        {
          id: 'draft-line-bbb',
          workshop_task_line_item_id: 'workshop-line-222',
          description: 'Labor 2',
          quantity: '1',
          unit_price: '40',
          tax_rate: 0,
        },
      ] as InvoiceItem[]

      expect(findInvoiceItemForWorkshopLine(invoiceItems, 'workshop-line-111')?.tax_rate).toBe(20)
      expect(findInvoiceItemForWorkshopLine(invoiceItems, 'workshop-line-222')?.tax_rate).toBe(0)
    })

    it('falls back to equal invoice item id for legacy fixtures', () => {
      const legacyItems = [
        { id: 'line-1', description: 'x', quantity: '1', unit_price: '1', tax_rate: 20 },
      ] as InvoiceItem[]
      expect(findInvoiceItemForWorkshopLine(legacyItems, 'line-1')?.id).toBe('line-1')
    })
  })
})
