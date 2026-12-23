import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import type { AgentProposal } from '@/api/agent-proposals'
import { canOpenEstimate } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionAccess } from '@/features/actions/use-action-access'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { workOrderDetailPath } from '@/features/actions/work-order-detail-actions'
import { isLineProposal } from '../proposal-groups'

const FOLLOW_UP_DURATION_MS = 15_000

const orderIdOf = (proposal: AgentProposal) =>
  isLineProposal(proposal) ? (proposal.workshop_order_summary?.id ?? null) : null

/**
 * Toast options that lead from an approval to the estimate of the order (AUT-2802): a new version, or telling the
 * customer about an overrun. Nothing when the customer has no sent or approved estimate.
 */
export function useEstimateFollowUp() {
  const { t } = useTranslation('agent')
  const navigate = useNavigate()
  const access = useActionAccess()

  const optionsFor = useCallback(
    (summary: AgentProposal['workshop_order_summary'], allOpenLinesApproved: boolean) => {
      const impact = summary?.estimate_impact
      if (!summary || !impact || !canOpenEstimate(access)) return undefined
      // The overrun flag counts every open line of the order; after a partial approval it may not hold.
      const notify = impact.over_threshold && allOpenLinesApproved
      const actionId = notify
        ? ENTITY_ACTION_IDS.workOrderNotifyEstimateOverrun
        : ENTITY_ACTION_IDS.workOrderReviseEstimate
      return {
        duration: FOLLOW_UP_DURATION_MS,
        actionButtonStyle: { minHeight: 44 },
        action: {
          label: notify ? t('approvals.impact.notify') : t('approvals.impact.newVersion'),
          onClick: () => void navigate(buildActionDialogHref(workOrderDetailPath(summary.id), actionId)),
        },
      }
    },
    [access, navigate, t],
  )

  /** Options for the success toast of a single approval. */
  const forProposal = useCallback(
    (proposal: AgentProposal, proposals: readonly AgentProposal[]) => {
      const orderId = orderIdOf(proposal)
      if (!orderId) return undefined
      const othersOpen = proposals.some(
        (other) => other.id !== proposal.id && other.status === 'PENDING' && orderIdOf(other) === orderId,
      )
      return optionsFor(proposal.workshop_order_summary, !othersOpen)
    },
    [optionsFor],
  )

  /** One follow-up toast per order that got lines from a bulk approval. */
  const announceBatch = useCallback(
    (appliedIds: readonly string[], proposals: readonly AgentProposal[]) => {
      const applied = new Set(appliedIds)
      const orders = new Map<string, AgentProposal>()
      for (const proposal of proposals) {
        const orderId = orderIdOf(proposal)
        if (orderId && applied.has(proposal.id)) orders.set(orderId, proposal)
      }
      for (const [orderId, proposal] of orders) {
        const open = proposals.some(
          (other) => other.status === 'PENDING' && orderIdOf(other) === orderId && !applied.has(other.id),
        )
        const options = optionsFor(proposal.workshop_order_summary, !open)
        const order = proposal.workshop_order_summary?.order_number ?? orderId.slice(0, 8)
        if (options) toast.info(t('approvals.impact.followUp', { order }), options)
      }
    },
    [optionsFor, t],
  )

  return { forProposal, announceBatch }
}
