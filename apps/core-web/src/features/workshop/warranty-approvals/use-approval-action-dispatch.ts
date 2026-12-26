import type { Access } from '@/access/access'
import { executeEntityAction, findEntityActionById } from '@/features/actions/entity-action'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import type {
  WarrantyApprovalActionContext,
  WarrantyApprovalActionDefinition,
  WarrantyApprovalsActionRecord,
} from '@/features/actions/warranty-approval-actions'

type ApprovalActionDispatch = {
  definitions: WarrantyApprovalActionDefinition[]
  record: WarrantyApprovalsActionRecord
  access: Access
  context: WarrantyApprovalActionContext
  /** The link waits until the requests are read. */
  ready: boolean
}

/** From Cmd+K: `?action=warrantyApproval.<what>.<request>` runs the same handler as the card button. */
export function useApprovalActionDispatch({ definitions, record, access, context, ready }: ApprovalActionDispatch) {
  useActionParamDispatch((actionId) => {
    if (!ready) return false
    const action = findEntityActionById(definitions, actionId, record, context)
    if (!action || !action.isAllowed(access)) return false
    executeEntityAction(action, record, context)
    return true
  })
}
