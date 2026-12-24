import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { AgentProposal } from '@/api/agent-proposals'
import { useActionAccess } from '@/features/actions/use-action-access'
import { resolveActionLabel } from '../agent-action-label'
import { useProposalDecisionDefinitions } from '../use-proposal-decision-actions'

/** What a card button needs to run the registry child action of one proposal. */
export function useDecisionButton({
  proposal,
  onDecide,
}: {
  proposal: AgentProposal
  onDecide: (proposal: AgentProposal) => void
}) {
  const { t } = useTranslation('agent')
  const access = useActionAccess()
  const definitions = useProposalDecisionDefinitions()
  const label = resolveActionLabel(t, proposal.action_type, proposal.workshop_order_summary?.order_number)
  const record = useMemo(() => ({ id: proposal.id, proposals: [{ key: proposal.id, label }] }), [proposal.id, label])
  const runContext = useMemo(() => ({ decide: () => onDecide(proposal) }), [onDecide, proposal])
  return { t, access, definitions, record, runContext }
}
