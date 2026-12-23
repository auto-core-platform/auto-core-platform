import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCompleteAgentProposal, type AgentProposal } from '@/api/agent-proposals'
import { getErrorMessage } from '@/lib/error-utils'
import { useReasonLocalizer } from '../proposal-reason'
import { loadSettledProposalMessage } from '../settled-proposal'

/** Marks a manual-only proposal as done; a refusal names what happened to it in the meantime. */
export function useCompleteProposal() {
  const { t } = useTranslation('agent')
  const localize = useReasonLocalizer()
  const { mutateAsync, isPending, variables } = useCompleteAgentProposal()
  const handleComplete = async (proposal: AgentProposal) => {
    try {
      await mutateAsync(proposal.id)
      toast.success(t('approvals.completeSuccess'))
    } catch (err: unknown) {
      const settled = await loadSettledProposalMessage(proposal.id, t, localize)
      toast.error(settled ?? getErrorMessage(err, t('approvals.completeError')))
    }
  }
  return { handleComplete, completingId: isPending ? variables : undefined }
}
