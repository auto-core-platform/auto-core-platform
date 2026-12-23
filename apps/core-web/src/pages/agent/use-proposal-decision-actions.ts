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

/**
 * Cmd+K entries to approve, reject or mark done, with one child per proposal the member can decide on the
 * open list, and to submit an expired proposal again.
 */
export function useProposalDecisionPalette(
  proposals: readonly AgentProposal[],
  onApprove: (proposal: AgentProposal) => void,
  onReject: (proposal: AgentProposal) => void,
  onComplete: (proposal: AgentProposal) => void,
  onResubmit: (proposal: AgentProposal) => void,
) {
  const { t } = useTranslation('agent')
  const access = useActionAccess()
  const { approveList, rejectList, completeList, resubmitList } = useProposalDecisionDefinitions()
  const approveRecord = useMemo(
    () => ({ id: 'approvals', proposals: proposalPaletteItems(t, proposals.filter(isBatchApprovable)) }),
    [proposals, t],
  )
  const rejectRecord = useMemo(
    () => ({
      id: 'approvals',
      proposals: proposalPaletteItems(t, proposals.filter((proposal) => proposal.status === 'PENDING')),
    }),
    [proposals, t],
  )
  const resubmitRecord = useMemo(
    () => ({
      id: 'approvals',
      proposals: proposalPaletteItems(
        t,
        proposals.filter((proposal) => isResubmittable(proposal) && !isApprovalBlocked(proposal)),
      ),
    }),
    [proposals, t],
  )
  const completeRecord = useMemo(
    () => ({
      id: 'approvals',
      proposals: proposalPaletteItems(
        t,
        proposals.filter((proposal) => proposal.status === 'PENDING' && proposal.tier === 'HUMAN_ONLY'),
      ),
    }),
    [proposals, t],
  )
  const decide = (run: (proposal: AgentProposal) => void) => (key: string) => {
    const proposal = proposals.find((candidate) => candidate.id === key)
    if (proposal) run(proposal)
  }
  const approve = useStableRun(decide(onApprove))
  const reject = useStableRun(decide(onReject))
  const complete = useStableRun(decide(onComplete))
  const approveContext = useMemo(() => ({ decide: approve }), [approve])
  const rejectContext = useMemo(() => ({ decide: reject }), [reject])
  const resubmit = useStableRun(decide(onResubmit))
  const resubmitContext = useMemo(() => ({ decide: resubmit }), [resubmit])
  usePublishPageActions(resubmitList, resubmitRecord, resubmitContext, access)
  const completeContext = useMemo(() => ({ decide: complete }), [complete])
  usePublishPageActions(approveList, approveRecord, approveContext, access)
  usePublishPageActions(rejectList, rejectRecord, rejectContext, access)
  usePublishPageActions(completeList, completeRecord, completeContext, access)
}
