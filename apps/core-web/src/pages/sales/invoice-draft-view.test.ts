import { describe, expect, it } from 'vitest'
import { invoiceDraftView } from './invoice-draft-view'

describe('invoiceDraftView', () => {
  it.each([
    ['a draft of a sales order', 'DRAFT', 'so-1', 'editable'],
    ['an issued invoice of a sales order', 'FINALIZED', 'so-1', 'notEditable'],
    ['a draft without a sales order', 'DRAFT', null, 'unsupported'],
    ['an issued invoice without a sales order', 'ISSUED', null, 'unsupported'],
  ] as const)('WHEN it is %s THEN the page shows it as expected', (_case, status, sales_order_id, view) => {
    expect(invoiceDraftView({ status, sales_order_id })).toBe(view)
  })
})
