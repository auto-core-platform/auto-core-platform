import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import type { AgentProposal } from '@/api/agent-proposals'
import { createAgentProposalDecisionActions } from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { proposalPaletteItems } from './proposal-label'
import { isApprovalBlocked, isBatchApprovable } from './proposal-groups'
import { isResubmittable } from './proposal-expiry'
import { useResubmitProposal } from './components/use-resubmit-proposal'

/** The approve, reject and resubmit definitions of an agent proposal, shared by the card buttons and Cmd+K. */
export function useProposalDecisionDefinitions() {
  const { t } = useTranslation('agent')
  return useMemo(() => {
    const { approve, reject, complete, resubmit } = createAgentProposalDecisionActions(t)
    return {
      approve,
      reject,
      complete,
      approveList: [approve],
      rejectList: [reject],
      completeList: [complete],
      resubmitList: [resubmit],
    }
  }, [t])
}

const isPending = (proposal: AgentProposal) => proposal.status === 'PENDING'
const isCompletable = (proposal: AgentProposal) => isPending(proposal) && proposal.tier === 'HUMAN_ONLY'
const canSubmitAgain = (proposal: AgentProposal) => isResubmittable(proposal) && !isApprovalBlocked(proposal)

/** Publishes one decision to Cmd+K, with one child per listed proposal it is eligible for. */
function usePublishDecision(
  definitions: ReturnType<typeof useProposalDecisionDefinitions>['approveList'],
  proposals: readonly AgentProposal[],
  eligible: (proposal: AgentProposal) => boolean,
  onDecide: (proposal: AgentProposal) => void,
) {
  const { t } = useTranslation('agent')
  const access = useActionAccess()
  const record = useMemo(
    () => ({ id: 'approvals', proposals: proposalPaletteItems(t, proposals.filter(eligible)) }),
    [proposals, eligible, t],
  )
  const run = useStableRun((key: string) => {
    const proposal = proposals.find((candidate) => candidate.id === key)
    if (proposal) onDecide(proposal)
  })
  const context = useMemo(() => ({ decide: run }), [run])
  usePublishPageActions(definitions, record, context, access)
}

/**
 * Cmd+K entries to approve, reject or mark done, with one child per proposal the member can decide on the
 * open list, and to submit an expired proposal again.
 */
export function useProposalDecisionPalette(
  proposals: readonly AgentProposal[],
  onApprove: (proposal: AgentProposal) => void,
  onReject: (proposal: AgentProposal) => void,
  onComplete: (proposal: AgentProposal) => void,
) {
  const { handleResubmit } = useResubmitProposal()
  const { approveList, rejectList, completeList, resubmitList } = useProposalDecisionDefinitions()
  usePublishDecision(resubmitList, proposals, canSubmitAgain, handleResubmit)
  usePublishDecision(approveList, proposals, isBatchApprovable, onApprove)
  usePublishDecision(rejectList, proposals, isPending, onReject)
  usePublishDecision(completeList, proposals, isCompletable, onComplete)
}
