import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useApproveAgentProposal, type AgentProposal } from '@/api/agent-proposals'
import { getApiErrorBody } from '@/api/api-error'
import { getErrorMessage } from '@/lib/error-utils'
import { isLineProposal } from '../proposal-groups'
import { proposalTitle } from '../proposal-label'
import { useReasonLocalizer } from '../proposal-reason'
import { loadSettledProposalMessage } from '../settled-proposal'
import { useCompleteProposal } from './use-complete-proposal'
import { useEstimateFollowUp } from './use-estimate-follow-up'

const serverMessageOf = (err: unknown): string | undefined => {
  const message = getApiErrorBody(err)?.message
  return typeof message === 'string' ? message : undefined
}

/**
 * The decisions that close a card: single approval (the toast names the localized reason when the
 * server refuses it) and "mark as done" of a manual-only proposal.
 */
export function useApproveProposal(proposals: readonly AgentProposal[]) {
  const { t } = useTranslation('agent')
  const localize = useReasonLocalizer()
  const approveMutation = useApproveAgentProposal()
  const followUp = useEstimateFollowUp()
  const handleApprove = async (proposal: AgentProposal) => {
    try {
      await approveMutation.mutateAsync(proposal.id)
      const message = isLineProposal(proposal)
        ? t('approvals.approveSuccessNamed', { title: proposalTitle(t, proposal) })
        : t('approvals.approveSuccess')
      const options = followUp.forProposal(proposal, proposals)
      if (options) toast.success(message, options)
      else toast.success(message)
    } catch (err: unknown) {
      const settled = await loadSettledProposalMessage(proposal.id, t, localize)
      toast.error(
        settled ??
          localize(null, serverMessageOf(err)) ??
          getErrorMessage(err, t('approvals.approveError')),
      )
    }
  }
  return { approveMutation, handleApprove, ...useCompleteProposal() }
}
