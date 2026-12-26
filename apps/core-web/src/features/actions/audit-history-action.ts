import { History } from 'lucide-react'
import type { NavigateFunction } from 'react-router-dom'

import { auditHistoryHref } from '@/components/settings/audit-entity-target'
import { canReadAuditHistory } from './action-role-predicates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type AuditHistoryRecord = 'customer' | 'vehicle' | 'invoice' | 'workshop_order' | 'vehicle_sale'

const AUDIT_ENTITY_TYPE: Record<AuditHistoryRecord, string> = {
  customer: 'Customer',
  vehicle: 'Vehicle',
  invoice: 'Invoice',
  workshop_order: 'WorkshopOrder',
  vehicle_sale: 'VehicleSale',
}

const ACTION_ID: Record<AuditHistoryRecord, string> = {
  customer: ids.customerAuditHistory,
  vehicle: ids.vehicleAuditHistory,
  invoice: ids.invoiceAuditHistory,
  workshop_order: ids.workOrderAuditHistory,
  vehicle_sale: ids.vehicleSaleAuditHistory,
}

export function auditHistoryTarget(record: AuditHistoryRecord, id: string): string {
  return auditHistoryHref(AUDIT_ENTITY_TYPE[record], id)
}

/** "Änderungsverlauf" of a record: same definition for the page link and Cmd+K. */
export function createAuditHistoryAction(
  record: AuditHistoryRecord,
  label: string,
): EntityActionDefinition<{ id: string }, { navigate: NavigateFunction }> {
  return {
    id: ACTION_ID[record],
    kind: 'navigate',
    label,
    icon: History,
    isAllowed: canReadAuditHistory,
    isEnabled: () => true,
    run: ({ id }, { navigate }) => { navigate(auditHistoryTarget(record, id)) },
  }
}
