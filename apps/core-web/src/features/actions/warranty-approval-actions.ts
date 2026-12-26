import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Banknote, Building2, FilePlus2, MessageSquareReply, TrendingUp } from 'lucide-react'

import type { WarrantyApproval } from '@/api/types'
import { formatDate } from '@/lib/format'
import { canOpenBackOfficeDetail } from './action-role-predicates'
import {
  ENTITY_ACTION_IDS,
  type EntityActionChild,
  type EntityActionDefinition,
} from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderWarrantyClaimsPath } from './work-order-detail-actions'
import { sanitizeActionIdSegment } from './work-order-row-actions'

/** The approval requests of one work order; `settled` means the order is billed or cancelled. */
export type WarrantyApprovalsActionRecord = {
  id: string
  settled: boolean
  approvals: WarrantyApproval[]
}

export type WarrantyApprovalPageHandlers = {
  answer: (requestId: string) => void
  askMore: (requestId: string) => void
  billCustomer: (requestId: string) => void
  billDealer: (requestId: string) => void
  createClaim: (requestId: string) => void
}

/** Without `page` (palette) an action opens the warranty tab with `?action=<id>`. */
export type WarrantyApprovalActionContext = {
  navigate: NavigateFunction
  page?: Partial<WarrantyApprovalPageHandlers>
}

export type WarrantyApprovalActionDefinition = EntityActionDefinition<
  WarrantyApprovalsActionRecord,
  WarrantyApprovalActionContext
>

export function warrantyApprovalActionId(parentId: string, requestId: string): string {
  return `${parentId}.${sanitizeActionIdSegment(requestId)}`
}

function isApproved(approval: WarrantyApproval): boolean {
  return approval.status === 'APPROVED' || approval.status === 'APPROVED_IN_PART'
}

function approvalAction(
  t: TFunction<'workshop'>,
  spec: Pick<WarrantyApprovalActionDefinition, 'id' | 'label' | 'icon' | 'kind'> & {
    handler: keyof WarrantyApprovalPageHandlers
    isAvailable: (approval: WarrantyApproval, record: WarrantyApprovalsActionRecord) => boolean
  },
): WarrantyApprovalActionDefinition {
  const children = (
    record: WarrantyApprovalsActionRecord,
  ): EntityActionChild<WarrantyApprovalsActionRecord, WarrantyApprovalActionContext>[] =>
    record.approvals
      .filter((approval) => spec.isAvailable(approval, record))
      .map((approval) => {
        const id = warrantyApprovalActionId(spec.id, approval.id)
        return {
          id,
          label: t('registryActions.warrantyApprovalOption', { date: formatDate(approval.askedOn) }),
          run: (row, context) => {
            const run = context.page?.[spec.handler]
            if (run) run(approval.id)
            else context.navigate(buildActionDialogHref(workOrderWarrantyClaimsPath(row.id), id))
          },
        }
      })
  return {
    id: spec.id,
    kind: spec.kind,
    label: spec.label,
    icon: spec.icon,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: (record) => record.approvals.some((approval) => spec.isAvailable(approval, record)),
    children,
    run: () => undefined,
  }
}

export function createWarrantyApprovalActions(
  t: TFunction<'workshop'>,
): WarrantyApprovalActionDefinition[] {
  return [
    approvalAction(t, {
      id: ENTITY_ACTION_IDS.warrantyApprovalAnswer,
      kind: 'dialog',
      label: t('registryActions.warrantyApprovalAnswer'),
      icon: MessageSquareReply,
      handler: 'answer',
      isAvailable: (approval) => !approval.claimId,
    }),
    approvalAction(t, {
      id: ENTITY_ACTION_IDS.warrantyApprovalAskMore,
      kind: 'dialog',
      label: t('registryActions.warrantyApprovalAskMore'),
      icon: TrendingUp,
      handler: 'askMore',
      isAvailable: (approval, record) =>
        !record.settled && !approval.superseded && approval.status !== 'ASKED',
    }),
    approvalAction(t, {
      id: ENTITY_ACTION_IDS.warrantyApprovalBillCustomer,
      kind: 'run',
      label: t('registryActions.warrantyApprovalBillCustomer'),
      icon: Banknote,
      handler: 'billCustomer',
      isAvailable: (approval, record) =>
        !record.settled && !approval.superseded && approval.status !== 'ASKED',
    }),
    approvalAction(t, {
      id: ENTITY_ACTION_IDS.warrantyApprovalBillDealer,
      kind: 'run',
      label: t('registryActions.warrantyApprovalBillDealer'),
      icon: Building2,
      handler: 'billDealer',
      isAvailable: (approval, record) =>
        !record.settled && !approval.superseded && approval.status === 'REFUSED',
    }),
    approvalAction(t, {
      id: ENTITY_ACTION_IDS.warrantyApprovalCreateClaim,
      kind: 'run',
      label: t('registryActions.warrantyApprovalCreateClaim'),
      icon: FilePlus2,
      handler: 'createClaim',
      isAvailable: (approval) => isApproved(approval) && !approval.superseded && !approval.claimId,
    }),
  ]
}
