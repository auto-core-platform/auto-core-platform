import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useRejectAgentProposal, type AgentProposal } from '@/api/agent-proposals'
import { getErrorMessage } from '@/lib/error-utils'
import { useReasonLocalizer } from '../proposal-reason'
import { loadSettledProposalMessage } from '../settled-proposal'

/** The proposal whose reject dialog is open, and the rejection with its toasts. */
export function useRejectProposal() {
  const { t } = useTranslation('agent')
  const localize = useReasonLocalizer()
  const rejectMutation = useRejectAgentProposal()
  const [rejectingProposal, setRejectingProposal] = useState<AgentProposal | null>(null)
  const handleConfirmReject = async (reason?: string) => {
    if (!rejectingProposal) return false
    try {
      await rejectMutation.mutateAsync({ id: rejectingProposal.id, reason })
      toast.success(t('approvals.rejectSuccess'))
      return true
    } catch (err: unknown) {
      const settled = await loadSettledProposalMessage(rejectingProposal.id, t, localize)
      toast.error(settled ?? getErrorMessage(err, t('approvals.rejectError')))
      // An already decided proposal cannot be rejected: close the dialog.
      return settled !== null
    }
  }
  return { rejectingProposal, setRejectingProposal, rejectMutation, handleConfirmReject }
}
