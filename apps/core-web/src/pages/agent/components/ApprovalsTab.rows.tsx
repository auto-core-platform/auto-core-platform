import type { AgentProposal } from '@/api/agent-proposals'
import type { AgentSupervisionTriageItem } from '@/api/agent-supervision-triage'
import { ProposalGroupSection } from './ApprovalsTab.groups'
import { ProposalCard } from './ApprovalsTab.proposalCard'
import { TriageCard } from './ApprovalsTab.triageCard'
import { isBatchApprovable, type GroupedRow } from '../proposal-groups'
import type { useBatchApproval } from './use-batch-approval'

type Row = GroupedRow<{ type: 'triage'; item: AgentSupervisionTriageItem }>

interface ApprovalsRowsProps {
  rows: Row[]
  batch: ReturnType<typeof useBatchApproval>
  canBatch: boolean
  expandedId: string | null
  approve: { isPending: boolean; variables: string | undefined }
  resubmit: { isPending: boolean; variables: string | undefined }
  onExpandedChange: (id: string | null) => void
  onApprove: (proposal: AgentProposal) => void
  onReject: (proposal: AgentProposal) => void
  onResubmit: (proposal: AgentProposal) => void
  onSelectTraceId?: (traceId: string) => void
}

/** The inbox rows: triage cards, order groups of line proposals and single proposal cards. */
export function ApprovalsRows({ rows, batch, canBatch, approve, resubmit, ...handlers }: ApprovalsRowsProps) {
  const renderProposal = (proposal: AgentProposal, inGroup = false) => (
    <ProposalCard
      key={proposal.id}
      inGroup={inGroup}
      proposal={proposal}
      isExpanded={handlers.expandedId === proposal.id}
      isActionPending={(approve.isPending && approve.variables === proposal.id) || batch.isPending}
      onExpandedChange={handlers.onExpandedChange}
      onApprove={handlers.onApprove}
      onReject={handlers.onReject}
      onResubmit={handlers.onResubmit}
      isResubmitPending={resubmit.isPending && resubmit.variables === proposal.id}
      onSelectTraceId={handlers.onSelectTraceId}
      selection={
        canBatch && isBatchApprovable(proposal)
          ? {
              checked: batch.selection.has(proposal.id),
              onChange: (checked) => batch.toggle(proposal.id, checked),
            }
          : undefined
      }
      failureReason={batch.failures.get(proposal.id)}
    />
  )

  return rows.map((row) => {
    if (row.type === 'triage') {
      return <TriageCard key={`${row.item.kind}-${row.item.entity_id}`} item={row.item} />
    }
    if (row.type === 'group') {
      return (
        <ProposalGroupSection key={`group-${row.group.key}`} group={row.group} batch={batch}>
          {row.group.proposals.map((proposal) => renderProposal(proposal, true))}
        </ProposalGroupSection>
      )
    }
    return renderProposal(row.proposal)
  })
}
