import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import type { Access } from '@/access/access'
import { can } from '@/access/access'
import type { WorkshopOrder } from '@/api/types'
import { useFinanceSettings } from '@/api/useFinance'
import {
  useAnswerWarrantyApproval,
  useApplyWarrantyApproval,
  useCreateClaimFromApproval,
  useCreateWarrantyApproval,
  useWarrantyApprovals,
} from '@/api/warranty-approvals'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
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
import { getErrorMessage } from '@/lib/error-utils'
import { AnswerApprovalDialog } from './AnswerApprovalDialog'
import { ApprovalCard } from './ApprovalCard'
import { AskApprovalDialog } from './AskApprovalDialog'
import { approvalLineOptions } from './approval-form'

type Dialog = { kind: 'ask'; previousId: string | null } | { kind: 'answer'; requestId: string } | null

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
  const query = useWarrantyApprovals(order.id)
  const settings = useFinanceSettings(undefined, { enabled: can(access, 'warranty_claim.read') })
  const create = useCreateWarrantyApproval(order.id)
  const answer = useAnswerWarrantyApproval(order.id)
  const apply = useApplyWarrantyApproval(order.id)
  const claim = useCreateClaimFromApproval(order.id)
  const [dialog, setDialog] = useState<Dialog>(null)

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

  const report = (error: unknown) => toast.error(getErrorMessage(error, t('warranty.approval.failed')))
  const bill = (requestId: string, restPayer: 'CUSTOMER' | 'DEALER') =>
    apply.mutate(
      { requestId, restPayer },
      { onSuccess: () => toast.success(t('warranty.approval.applied')), onError: report },
    )
  const page: WarrantyApprovalPageHandlers = {
    answer: (requestId) => setDialog({ kind: 'answer', requestId }),
    askMore: (previousId) => setDialog({ kind: 'ask', previousId }),
    billCustomer: (requestId) => bill(requestId, 'CUSTOMER'),
    billDealer: (requestId) => bill(requestId, 'DEALER'),
    createClaim: (requestId) =>
      claim.mutate(requestId, {
        onSuccess: (created) => {
          toast.success(t('warrantyClaimsPage.created'))
          onClaimCreated(created.id)
        },
        onError: report,
      }),
  }

  const askContext: WorkOrderDetailActionContext = {
    navigate,
    page: { askWarrantyApproval: () => setDialog({ kind: 'ask', previousId: null }) },
  }
  useRegistryActionParam([askAction], order, askContext, access)
  // From Cmd+K: `?action=warrantyApproval.<what>.<request>` runs the same handler as the card button.
  const loaded = query.data !== undefined
  const dispatch = (actionId: string) => {
    if (!loaded) return false
    const context = { navigate, page }
    const action = findEntityActionById(definitions, actionId, record, context)
    if (!action || !action.isAllowed(access)) return false
    executeEntityAction(action, record, context)
    return true
  }
  useActionParamDispatch(dispatch)

  const answering = dialog?.kind === 'answer' ? approvals.find((item) => item.id === dialog.requestId) : undefined
  const previous =
    dialog?.kind === 'ask' ? (approvals.find((item) => item.id === dialog.previousId) ?? null) : null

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
      {query.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(query.error, t('warranty.approval.loadError'))}
        </p>
      ) : query.isLoading ? (
        <CardSkeleton />
      ) : approvals.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          {t('warranty.approval.empty')}
        </p>
      ) : (
        <ul className="space-y-3">
          {approvals.map((approval) => (
            <ApprovalCard
              key={approval.id}
              approval={approval}
              previous={approvals.find((item) => item.id === approval.previousRequestId)}
              record={record}
              definitions={definitions}
              access={access}
              page={page}
              navigate={navigate}
              busy={apply.isPending || claim.isPending}
              splitEnabled={settings.data?.split_invoicing_enabled === true}
            />
          ))}
        </ul>
      )}
      {dialog?.kind === 'ask' ? (
        <AskApprovalDialog
          lines={approvalLineOptions(order.tasks ?? [])}
          previous={previous}
          isSubmitting={create.isPending}
          onClose={() => setDialog(null)}
          onCreate={(payload) => create.mutate(payload, { onSuccess: () => setDialog(null), onError: report })}
        />
      ) : null}
      {answering ? (
        <AnswerApprovalDialog
          approval={answering}
          isSubmitting={answer.isPending}
          onClose={() => setDialog(null)}
          onSave={(payload) =>
            answer.mutate(
              { requestId: answering.id, payload },
              { onSuccess: () => setDialog(null), onError: report },
            )
          }
        />
      ) : null}
    </section>
  )
}
