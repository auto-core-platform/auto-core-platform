import { useMemo } from 'react'
import { CheckCheck, CheckCircle2, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { lineRemoveChildId } from '@/features/actions/page-control-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import type { AgentProposal } from '@/api/agent-proposals'
import { WARNING } from '@/components/status/status-class-map'
import { cn } from '@/lib/utils'
import { resolveActionLabel } from '../agent-action-label'
import { hasProposalWarnings } from '../agent-proposal-warnings'
import { useProposalDecisionDefinitions } from '../use-proposal-decision-actions'

type DecisionButtonProps = {
  proposal: AgentProposal
  disabled: boolean
  onDecide: (proposal: AgentProposal) => void
  /** The card owns the colours of both buttons. */
  className: string
}

function useDecisionButton({ proposal, onDecide }: Pick<DecisionButtonProps, 'proposal' | 'onDecide'>) {
  const { t } = useTranslation('agent')
  const access = useActionAccess()
  const definitions = useProposalDecisionDefinitions()
  const label = resolveActionLabel(t, proposal.action_type, proposal.workshop_order_summary?.order_number)
  const record = useMemo(() => ({ id: proposal.id, proposals: [{ key: proposal.id, label }] }), [proposal.id, label])
  const runContext = useMemo(() => ({ decide: () => onDecide(proposal) }), [onDecide, proposal])
  return { t, access, definitions, record, runContext }
}

/** "Approve" of a pending proposal: the registry child action of that proposal, the same entry Cmd+K offers. */
export function ApproveProposalButton({ proposal, disabled, onDecide, className, pending }: DecisionButtonProps & { pending: boolean }) {
  const { t, access, definitions, record, runContext } = useDecisionButton({ proposal, onDecide })
  const warned = hasProposalWarnings(proposal)
  const idleLabel = warned ? t('approvals.warning.approveAnyway') : t('approvals.approve')
  return (
    <RegistryActionByIdButton
      definitions={definitions.approveList}
      actionId={lineRemoveChildId(ENTITY_ACTION_IDS.agentProposalApprove, proposal.id)}
      record={record}
      runContext={runContext}
      access={access}
      variant="default"
      size="sm"
      label={pending ? t('approvals.approving') : idleLabel}
      icon={CheckCircle2}
      iconClassName="mr-1.5"
      disabled={disabled}
      whenUnavailable="disable"
      className={warned ? cn('border', WARNING, 'border-warning text-foreground hover:bg-muted pointer-coarse:min-h-11') : className}
      data-testid={`approve-btn-${proposal.id}`}
    />
  )
}

/** "Reject" of a pending proposal: the registry child action of that proposal, the same entry Cmd+K offers. */
export function RejectProposalButton({ proposal, disabled, onDecide, className }: DecisionButtonProps) {
  const { t, access, definitions, record, runContext } = useDecisionButton({ proposal, onDecide })
  return (
    <RegistryActionByIdButton
      definitions={definitions.rejectList}
      actionId={lineRemoveChildId(ENTITY_ACTION_IDS.agentProposalReject, proposal.id)}
      record={record}
      runContext={runContext}
      access={access}
      variant="outline"
      size="sm"
      label={t('approvals.reject')}
      icon={XCircle}
      iconClassName="mr-1.5"
      disabled={disabled}
      whenUnavailable="disable"
      className={className}
      data-testid={`reject-btn-${proposal.id}`}
    />
  )
}

/** "Mark as done" of a pending manual-only proposal: the registry child action, the same entry Cmd+K offers. */
export function CompleteProposalButton({ proposal, disabled, onDecide, className }: DecisionButtonProps) {
  const { t, access, definitions, record, runContext } = useDecisionButton({ proposal, onDecide })
  return (
    <RegistryActionByIdButton
      definitions={definitions.completeList}
      actionId={lineRemoveChildId(ENTITY_ACTION_IDS.agentProposalComplete, proposal.id)}
      record={record}
      runContext={runContext}
      access={access}
      variant="outline"
      size="sm"
      label={t('approvals.complete')}
      icon={CheckCheck}
      iconClassName="mr-1.5"
      disabled={disabled}
      whenUnavailable="disable"
      className={className}
      data-testid={`complete-btn-${proposal.id}`}
    />
  )
}
