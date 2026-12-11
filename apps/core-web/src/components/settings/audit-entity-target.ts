import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { AuditLog } from '@/api/audit'

type Snapshot = Record<string, unknown>

const ROUTE_BY_ENTITY_TYPE: Record<string, string> = {
  Customer: APP_ROUTE_PATHS.customerDetail,
  Vehicle: APP_ROUTE_PATHS.vehicleDetail,
  Invoice: APP_ROUTE_PATHS.salesInvoiceDetail,
  WorkshopOrder: APP_ROUTE_PATHS.workshopOrderDetail,
}

function asSnapshot(value: unknown): Snapshot {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Snapshot) : {}
}

function text(snapshot: Snapshot, key: string): string {
  const value = snapshot[key]
  return typeof value === 'string' ? value.trim() : ''
}

function labelFromSnapshot(entityType: string, snapshot: Snapshot): string {
  switch (entityType) {
    case 'Customer': {
      const person = [text(snapshot, 'first_name'), text(snapshot, 'last_name')].filter(Boolean).join(' ')
      return text(snapshot, 'company_name') || person
    }
    case 'Vehicle':
      return text(snapshot, 'plate') || [text(snapshot, 'make'), text(snapshot, 'model')].filter(Boolean).join(' ')
    case 'Invoice':
      return text(snapshot, 'invoice_number') || text(snapshot, 'draft_number')
    case 'WorkshopOrder':
      return text(snapshot, 'order_number')
    default:
      return ''
  }
}

/** Readable name of the audited record (customer name, invoice number, plate, order number); '' when the snapshots carry none. */
export function auditEntityLabel(log: Pick<AuditLog, 'entityType'> & { after?: unknown; before?: unknown }): string {
  return labelFromSnapshot(log.entityType, asSnapshot(log.after)) || labelFromSnapshot(log.entityType, asSnapshot(log.before))
}

/** Detail route of the audited record, or null when the type has no detail page or the record was deleted. */
export function auditEntityHref(log: Pick<AuditLog, 'entityType' | 'entityId' | 'action'>, deletedIds: ReadonlySet<string>): string | null {
  const pattern = ROUTE_BY_ENTITY_TYPE[log.entityType]
  if (!pattern || log.action === 'DELETE' || deletedIds.has(log.entityId)) return null
  return pattern.replace(':id', encodeURIComponent(log.entityId))
}

export function auditDeletedIds(logs: readonly Pick<AuditLog, 'entityId' | 'action'>[]): Set<string> {
  return new Set(logs.filter((log) => log.action === 'DELETE').map((log) => log.entityId))
}

export function auditHistoryHref(entityType: string, entityId: string): string {
  const params = new URLSearchParams({ auditEntityType: entityType, auditEntityId: entityId })
  return `${APP_ROUTE_PATHS.settings}/audit-logs?${params.toString()}`
}
