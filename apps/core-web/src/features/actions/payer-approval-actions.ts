import { FileText, Pencil, UserCheck } from 'lucide-react'
import type { TFunction } from 'i18next'

import { canAny } from '@/access/access'
import { canEditBillTo } from './action-role-predicates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type PayerApprovalContext = {
  editApprover: () => void
  recordApproval: () => void
  openDocument: () => void
}
type PayerApprovalAction = EntityActionDefinition<{ id: string }, PayerApprovalContext>

/** AUT-4588: approver, the payer's approval and its PDF on a workshop order. */
export function createPayerApprovalActions(t: TFunction<'workshop'>) {
  const editApprover: PayerApprovalAction = {
    id: ids.workOrderEditApprover,
    kind: 'run',
    label: t('payerApproval.approver'),
    icon: Pencil,
    isAllowed: canEditBillTo,
    isEnabled: () => true,
    run: (_record, context) => context.editApprover(),
  }
  const recordApproval: PayerApprovalAction = {
    id: ids.workOrderRecordPayerApproval,
    kind: 'run',
    label: t('payerApproval.record'),
    icon: UserCheck,
    isAllowed: canEditBillTo,
    isEnabled: () => true,
    run: (_record, context) => context.recordApproval(),
  }
  const openDocument: PayerApprovalAction = {
    id: ids.workOrderOpenPayerApproval,
    kind: 'run',
    label: t('payerApproval.openDocument'),
    icon: FileText,
    // Reading the order is not enough for the insurer's document: the API asks for one of these (AUT-4919).
    isAllowed: (access) => canEditBillTo(access) && canAny(access, ['workshop.estimate.read', 'workshop.order.update']),
    isEnabled: () => true,
    run: (_record, context) => context.openDocument(),
  }
  return [editApprover, recordApproval, openDocument] as const
}
