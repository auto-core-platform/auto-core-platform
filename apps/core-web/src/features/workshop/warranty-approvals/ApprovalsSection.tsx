import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { Access } from '@/access/access'
import { can } from '@/access/access'
import type { WorkshopOrder } from '@/api/types'
import { useFinanceSettings } from '@/api/useFinance'
import { useWarrantyApprovals } from '@/api/warranty-approvals'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { executeEntityAction, findEntityActionById } from '@/features/actions/entity-action'
import { useActionParamDispatch, useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWarrantyApprovalActions,
  type WarrantyApprovalPageHandlers,
  type WarrantyApprovalsActionRecord,
} from '@/features/actions/warranty-approval-actions'
import {
  createWorkOrderAskWarrantyApprovalAction,
  type WorkOrderDetailActionContext,
} from '@/features/actions/work-order-detail-actions'
import { ApprovalDialogs, type ApprovalDialogState } from './ApprovalDialogs'
import { approvalLineOptions } from './approval-form'
import { ApprovalList } from './ApprovalList'
import { useApprovalCommands } from './use-approval-commands'

type ApprovalsSectionProps = {
  order: WorkshopOrder
  access: Access
  /** Shows the claim that was just made from a request. */
  onClaimCreated: (claimId: string) => void
}

/** AUT-4582: the requests to the manufacturer before the repair, above the claims of the order. */
export function ApprovalsSection({ order, access, onClaimCreated }: ApprovalsSectionProps) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const query = useWarrantyApprovals(order.id, order)
  const settings = useFinanceSettings(undefined, { enabled: can(access, 'warranty_claim.read') })
  const commands = useApprovalCommands(order.id, onClaimCreated)
  const [dialog, setDialog] = useState<ApprovalDialogState>(null)

  const approvals = useMemo(() => query.data?.data ?? [], [query.data])
  const definitions = useMemo(() => createWarrantyApprovalActions(t), [t])
  const askAction = useMemo(() => createWorkOrderAskWarrantyApprovalAction(t), [t])
  const record: WarrantyApprovalsActionRecord = useMemo(
    () => ({
      id: order.id,
      settled: order.status === 'INVOICED' || order.status === 'CANCELLED',
      approvals,
    }),
    [order.id, order.status, approvals],
  )

  const page: WarrantyApprovalPageHandlers = {
    answer: (requestId) => setDialog({ kind: 'answer', requestId }),
    askMore: (previousId) => setDialog({ kind: 'ask', previousId }),
    billCustomer: (requestId) => commands.bill(requestId, 'CUSTOMER'),
    billDealer: (requestId) => commands.bill(requestId, 'DEALER'),
    createClaim: commands.createClaim,
  }

  const askContext: WorkOrderDetailActionContext = {
    navigate,
    page: { askWarrantyApproval: () => setDialog({ kind: 'ask', previousId: null }) },
  }
  useRegistryActionParam([askAction], order, askContext, access)
  // From Cmd+K: `?action=warrantyApproval.<what>.<request>` runs the same handler as the card button.
  // Not on old data: the dialog for more takes over the covered lines only once, when it opens.
  const loaded = query.data !== undefined && !query.isFetching
  const dispatch = (actionId: string) => {
    if (!loaded) return false
    const context = { navigate, page }
    const action = findEntityActionById(definitions, actionId, record, context)
    if (!action || !action.isAllowed(access)) return false
    executeEntityAction(action, record, context)
    return true
  }
  useActionParamDispatch(dispatch)

  return (
    <section className="space-y-3" aria-label={t('warranty.approval.title')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t('warranty.approval.title')}</h2>
        <RegistryActionButton
          action={askAction}
          record={order}
          runContext={askContext}
          access={access}
          className="max-md:min-h-11"
        />
      </div>
      <ApprovalList
        approvals={approvals}
        isLoading={query.isLoading}
        error={query.isError ? query.error : null}
        record={record}
        definitions={definitions}
        access={access}
        page={page}
        navigate={navigate}
        busy={commands.busy || query.isFetching}
        splitEnabled={settings.data?.split_invoicing_enabled === true}
      />
      <ApprovalDialogs
        dialog={dialog}
        approvals={approvals}
        lines={approvalLineOptions(order.tasks ?? [])}
        commands={commands}
        onClose={() => setDialog(null)}
      />
    </section>
  )
}
