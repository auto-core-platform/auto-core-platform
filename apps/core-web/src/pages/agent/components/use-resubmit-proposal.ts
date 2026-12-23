import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useResubmitAgentProposal, type AgentProposal } from '@/api/agent-proposals'
import { getApiErrorBody } from '@/api/api-error'
import { getErrorMessage } from '@/lib/error-utils'
import { useReasonLocalizer } from '../proposal-reason'

/** Shared reason copy tells the user to reject; an expired card has no "Reject", so these codes get their own. */
function useResubmitReason() {
  const { t } = useTranslation('agent')
  const localize = useReasonLocalizer()
  return (code: string | undefined): string | null => {
    if (code === 'AGENT_PROPOSAL_TARGET_CHANGED') return t('approvals.resubmitTargetGone')
    if (code === 'AGENT_PROPOSAL_ORDER_CANCELLED') return t('approvals.resubmitCancelled')
    return code === 'AGENT_PROPOSAL_ORDER_LOCKED' ? t('approvals.resubmitLocked') : localize(code)
  }
}

/** Submits an expired proposal again, with a toast that names why the server refused. */
export function useResubmitProposal() {
  const { t } = useTranslation('agent')
  const reasonFor = useResubmitReason()
  const resubmitMutation = useResubmitAgentProposal()
  const handleResubmit = async (proposal: AgentProposal) => {
    try {
      await resubmitMutation.mutateAsync(proposal.id)
      toast.success(t('approvals.resubmitSuccess'))
    } catch (err: unknown) {
      toast.error(reasonFor(getApiErrorBody(err)?.code) ?? getErrorMessage(err, t('approvals.resubmitError')))
    }
  }
  return { resubmitMutation, handleResubmit }
}
