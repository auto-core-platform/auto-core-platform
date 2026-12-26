import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Link } from 'react-router-dom'

import type { Access } from '@/access/access'
import type { WarrantyApproval } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import {
  warrantyApprovalActionId,
  type WarrantyApprovalActionContext,
  type WarrantyApprovalActionDefinition,
  type WarrantyApprovalsActionRecord,
  type WarrantyApprovalPageHandlers,
} from '@/features/actions/warranty-approval-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { WARRANTY_CLAIM_SEARCH_PARAM } from '@/features/actions/warranty-claim-actions'
import { formatDate } from '@/lib/format'
import { formatEur, warrantyClaimTypeLabel } from '../warranty-claims/warranty-claim-form'
import { ApprovalSummary } from './ApprovalSummary'

export type ApprovalCardProps = {
  approval: WarrantyApproval
  previous: WarrantyApproval | undefined
  record: WarrantyApprovalsActionRecord
  definitions: WarrantyApprovalActionDefinition[]
  access: Access
  page: WarrantyApprovalPageHandlers
  navigate: NavigateFunction
  busy: boolean
  splitEnabled: boolean
}

/** Why a button for the order lines is disabled while split invoicing is off. */
function splitOffHint(t: TFunction<'workshop'>, approval: WarrantyApproval, settled: boolean, splitEnabled: boolean) {
  if (splitEnabled || settled || approval.superseded || approval.status === 'ASKED') return null
  return approval.status === 'REFUSED' ? t('warranty.approval.dealerSplitOff') : t('warranty.approval.splitOff')
}

export function ApprovalCard({
  approval,
  previous,
  record,
  definitions,
  access,
  page,
  navigate,
  busy,
  splitEnabled,
}: ApprovalCardProps) {
  const { t } = useTranslation('workshop')
  const runContext: WarrantyApprovalActionContext = { navigate, page }
  const approved = approval.status === 'APPROVED' || approval.status === 'APPROVED_IN_PART'
  // Without split invoicing only the customer can pay, so approved shares cannot go on the lines.
  const splitMissing = approved && !splitEnabled

  const splitHint = splitOffHint(t, approval, record.settled, splitEnabled)

  const button = (parentId: string, label: string, disabled = false) => (
    <RegistryActionByIdButton
      definitions={definitions}
      actionId={warrantyApprovalActionId(parentId, approval.id)}
      record={record}
      runContext={runContext}
      access={access}
      label={label}
      disabled={busy || disabled}
      className="max-md:min-h-11"
    />
  )

  return (
    <li className="space-y-3 rounded-lg border bg-card p-4" data-testid="approval-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {warrantyClaimTypeLabel(approval.type)} · {formatEur(approval.plannedAmountNet)}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {approval.superseded ? <Badge variant="outline">{t('warranty.approval.replaced')}</Badge> : null}
          <StatusBadge status={approval.status} label={t(`warranty.approval.status.${approval.status}`)} />
        </span>
      </div>
      <p className="text-sm">{approval.reason}</p>
      <p className="text-sm text-muted-foreground">
        {t('warranty.approval.askedOn', { date: formatDate(approval.askedOn) })}
        {approval.approvalNumber ? ` · ${t('warranty.approval.number', { number: approval.approvalNumber })}` : ''}
        {approval.validUntil ? ` · ${t('warranty.approval.validUntil', { date: formatDate(approval.validUntil) })}` : ''}
        {previous ? ` · ${t('warranty.approval.follows', { date: formatDate(previous.askedOn) })}` : ''}
      </p>
      <ApprovalSummary approval={approval} />
      <div className="flex flex-wrap items-start gap-2">
        {button(ENTITY_ACTION_IDS.warrantyApprovalAnswer, t('warranty.approval.action.answer'))}
        {button(
          ENTITY_ACTION_IDS.warrantyApprovalBillCustomer,
          approved ? t('warranty.approval.action.applyShares') : t('warranty.approval.action.toCustomer'),
          splitMissing,
        )}
        {button(ENTITY_ACTION_IDS.warrantyApprovalBillDealer, t('warranty.approval.action.toDealer'), !splitEnabled)}
        {button(ENTITY_ACTION_IDS.warrantyApprovalCreateClaim, t('warranty.approval.action.createClaim'))}
        {button(ENTITY_ACTION_IDS.warrantyApprovalAskMore, t('warranty.approval.action.askMore'))}
        {approval.claimId ? (
          <Link
            to={`?${WARRANTY_CLAIM_SEARCH_PARAM}=${approval.claimId}`}
            className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
          >
            {t('warranty.approval.action.openClaim')}
          </Link>
        ) : null}
      </div>
      {splitHint ? <p className="text-xs text-muted-foreground">{splitHint}</p> : null}
    </li>
  )
}
