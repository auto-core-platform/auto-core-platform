import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import type { AgentProposal } from '@/api/agent-proposals'
import { createAgentProposalDecisionActions } from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { resolveActionLabel } from './agent-action-label'
import { isBatchApprovable } from './proposal-groups'

function proposalItem(t: TFunction<'agent'>, proposal: AgentProposal) {
  return {
    key: proposal.id,
    label: resolveActionLabel(t, proposal.action_type, proposal.workshop_order_summary?.order_number),
  }
}

/** The approve and reject definitions of an agent proposal, shared by the card buttons and Cmd+K. */
export function useProposalDecisionDefinitions() {
  const { t } = useTranslation('agent')
  return useMemo(() => {
    const { approve, reject } = createAgentProposalDecisionActions(t)
    return { approve, reject, approveList: [approve], rejectList: [reject] }
  }, [t])
}

/** Cmd+K entries "Approve proposal" / "Reject proposal" with one child per proposal the member can decide on the open list. */
export function useProposalDecisionPalette(
  proposals: readonly AgentProposal[],
  onApprove: (proposal: AgentProposal) => void,
  onReject: (proposal: AgentProposal) => void,
) {
  const { t } = useTranslation('agent')
  const access = useActionAccess()
  const { approveList, rejectList } = useProposalDecisionDefinitions()
  const approveRecord = useMemo(
    () => ({ id: 'approvals', proposals: proposals.filter(isBatchApprovable).map((proposal) => proposalItem(t, proposal)) }),
    [proposals, t],
  )
  const rejectRecord = useMemo(
    () => ({
      id: 'approvals',
      proposals: proposals.filter((proposal) => proposal.status === 'PENDING').map((proposal) => proposalItem(t, proposal)),
    }),
    [proposals, t],
  )
  const decide = (run: (proposal: AgentProposal) => void) => (key: string) => {
    const proposal = proposals.find((candidate) => candidate.id === key)
    if (proposal) run(proposal)
  }
  const approve = useStableRun(decide(onApprove))
  const reject = useStableRun(decide(onReject))
  const approveContext = useMemo(() => ({ decide: approve }), [approve])
  const rejectContext = useMemo(() => ({ decide: reject }), [reject])
  usePublishPageActions(approveList, approveRecord, approveContext, access)
  usePublishPageActions(rejectList, rejectRecord, rejectContext, access)
}
