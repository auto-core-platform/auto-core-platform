import type { Access } from '@/access/access'
import { useNavigate } from 'react-router-dom'

import {
  RegistryActionByIdButton,
  type RegistryActionButtonProps,
} from '@/features/actions/RegistryActionButton'
import type {
  WorkOrderDetailActionContext,
  WorkOrderDetailActionDefinition,
  WorkOrderDetailPageHandlers,
  WorkOrderDetailRecord,
} from '@/features/actions/work-order-detail-actions'

/** The registry actions of the open work order, with the record and access they are gated on. */
export type WorkOrderDetailActionBinding = {
  definitions: WorkOrderDetailActionDefinition[]
  record: WorkOrderDetailRecord
  access: Access
  /** Preview, regenerate and discard handlers of the draft invoice, with their pending states (AUT-2422). */
  draft?: { page: WorkOrderDetailPageHandlers; pending: boolean; previewPending?: boolean }
}

type WorkOrderDetailActionButtonProps = Omit<
  RegistryActionButtonProps<WorkOrderDetailRecord, WorkOrderDetailActionContext>,
  'action' | 'record' | 'runContext' | 'access'
> & {
  binding: WorkOrderDetailActionBinding
  /** A top-level id or a child id (e.g. `workOrder.deleteTask.<task>`). */
  actionId: string
  page: WorkOrderDetailPageHandlers
}

/** A work order page button rendered from the registry, so it is gated and run like the Cmd+K action. */
export function WorkOrderDetailActionButton({
  binding,
  actionId,
  page,
  ...buttonProps
}: WorkOrderDetailActionButtonProps) {
  const navigate = useNavigate()
  return (
    <RegistryActionByIdButton
      definitions={binding.definitions}
      actionId={actionId}
      record={binding.record}
      runContext={{ navigate, page }}
      access={binding.access}
      {...buttonProps}
    />
  )
}
