import { describe, expect, it } from 'vitest'
import { auditEntityHref, auditEntityLabel, auditHistoryHref, isAuditEntityDeleted } from './audit-entity-target'

describe('audit entity target', () => {
  it.each([
    ['person customer', { entityType: 'Customer', before: null, after: { first_name: 'Anna', last_name: 'Huber' } }, 'Anna Huber'],
    ['company customer', { entityType: 'Customer', before: null, after: { company_name: 'Huber GmbH', first_name: 'A', last_name: 'H' } }, 'Huber GmbH'],
    ['deleted customer (before only)', { entityType: 'Customer', before: { first_name: 'Karl', last_name: 'Weg' }, after: null }, 'Karl Weg'],
    ['vehicle with plate', { entityType: 'Vehicle', before: null, after: { plate: 'W-123AB', make: 'VW' } }, 'W-123AB'],
    ['vehicle without plate', { entityType: 'Vehicle', before: null, after: { make: 'VW', model: 'Golf' } }, 'VW Golf'],
    ['finalized invoice', { entityType: 'Invoice', before: null, after: { invoice_number: 'RE-2026-0007' } }, 'RE-2026-0007'],
    ['draft invoice', { entityType: 'Invoice', before: null, after: { invoice_number: null, draft_number: 'RE-D-4' } }, 'RE-D-4'],
    ['credit note', { entityType: 'CreditNote', before: null, after: { credit_number: 'GS-2026-0003' } }, 'GS-2026-0003'],
    ['workshop order', { entityType: 'WorkshopOrder', before: { order_number: 'WO-1' }, after: null }, 'WO-1'],
    ['no snapshot', { entityType: 'Customer', before: null, after: null }, ''],
    ['unusable snapshot', { entityType: 'Customer', before: [], after: 'x' }, ''],
    ['type without label', { entityType: 'ImportJob', before: null, after: { name: 'x' } }, ''],
  ])('labels %s', (_name, log, expected) => {
    expect(auditEntityLabel(log)).toBe(expected)
  })

  it.each([
    ['Customer', 'c 1', '/customers/c%201'],
    ['Vehicle', 'v1', '/vehicles/v1'],
    ['Invoice', 'i1', '/sales/invoices/i1'],
    ['CreditNote', 'c1', '/finance/credit-notes/c1'],
    ['WorkshopOrder', 'w1', '/workshop/orders/w1'],
    ['ImportJob', 'j1', null],
  ])('links %s to its detail page', (entityType, entityId, href) => {
    expect(auditEntityHref({ entityType, entityId, action: 'UPDATE' })).toBe(href)
  })

  it('does not link deleted records, also not their UPDATE rows when the server flags them', () => {
    expect(auditEntityHref({ entityType: 'Customer', entityId: 'c1', action: 'DELETE' })).toBeNull()
    expect(auditEntityHref({ entityType: 'Customer', entityId: 'c1', action: 'UPDATE', entityDeleted: true })).toBeNull()
    expect(isAuditEntityDeleted({ action: 'UPDATE', entityDeleted: false })).toBe(false)
  })

  it('builds the filtered audit log link', () => {
    expect(auditHistoryHref('Customer', 'c1')).toBe('/settings/audit-logs?filter_entityType=Customer&filter_entityId=c1')
  })
})
