import { describe, expect, it } from 'vitest'
import { auditDeletedIds, auditEntityHref, auditEntityLabel, auditHistoryHref } from './audit-entity-target'

describe('audit entity target', () => {
  it('labels customers, vehicles, invoices and orders from the snapshots (after first, then before)', () => {
    expect(auditEntityLabel({ entityType: 'Customer', before: null, after: { first_name: 'Anna', last_name: 'Huber' } })).toBe('Anna Huber')
    expect(auditEntityLabel({ entityType: 'Customer', before: null, after: { company_name: 'Huber GmbH', first_name: 'A', last_name: 'H' } })).toBe('Huber GmbH')
    expect(auditEntityLabel({ entityType: 'Customer', before: { first_name: 'Karl', last_name: 'Weg' }, after: null })).toBe('Karl Weg')
    expect(auditEntityLabel({ entityType: 'Vehicle', before: null, after: { plate: 'W-123AB', make: 'VW' } })).toBe('W-123AB')
    expect(auditEntityLabel({ entityType: 'Vehicle', before: null, after: { make: 'VW', model: 'Golf' } })).toBe('VW Golf')
    expect(auditEntityLabel({ entityType: 'Invoice', before: null, after: { invoice_number: 'RE-2026-0007' } })).toBe('RE-2026-0007')
    expect(auditEntityLabel({ entityType: 'Invoice', before: null, after: { invoice_number: null, draft_number: 'RE-D-4' } })).toBe('RE-D-4')
    expect(auditEntityLabel({ entityType: 'WorkshopOrder', before: { order_number: 'WO-1' }, after: null })).toBe('WO-1')
  })

  it('returns an empty label without a usable snapshot or for other types', () => {
    expect(auditEntityLabel({ entityType: 'Customer', before: null, after: null })).toBe('')
    expect(auditEntityLabel({ entityType: 'Customer', before: [], after: 'x' })).toBe('')
    expect(auditEntityLabel({ entityType: 'ImportJob', before: null, after: { name: 'x' } })).toBe('')
  })

  it('links the four record types to their detail page', () => {
    const none = new Set<string>()
    expect(auditEntityHref({ entityType: 'Customer', entityId: 'c 1', action: 'UPDATE' }, none)).toBe('/customers/c%201')
    expect(auditEntityHref({ entityType: 'Vehicle', entityId: 'v1', action: 'CREATE' }, none)).toBe('/vehicles/v1')
    expect(auditEntityHref({ entityType: 'Invoice', entityId: 'i1', action: 'UPDATE' }, none)).toBe('/sales/invoices/i1')
    expect(auditEntityHref({ entityType: 'WorkshopOrder', entityId: 'w1', action: 'UPDATE' }, none)).toBe('/workshop/orders/w1')
    expect(auditEntityHref({ entityType: 'ImportJob', entityId: 'j1', action: 'UPDATE' }, none)).toBeNull()
  })

  it('does not link deleted records, also not their earlier entries on the page', () => {
    const logs = [
      { entityType: 'Customer', entityId: 'c1', action: 'DELETE' as const },
      { entityType: 'Customer', entityId: 'c1', action: 'UPDATE' as const },
    ]
    const deleted = auditDeletedIds(logs)
    expect(auditEntityHref(logs[0]!, deleted)).toBeNull()
    expect(auditEntityHref(logs[1]!, deleted)).toBeNull()
  })

  it('builds the filtered audit log link', () => {
    expect(auditHistoryHref('Customer', 'c1')).toBe('/settings/audit-logs?auditEntityType=Customer&auditEntityId=c1')
  })
})
