import { useEffect, useState } from 'react'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { BatchSelectionBar } from './ApprovalsTab.groups'
import { ApprovalsRows } from './ApprovalsTab.rows'
import { InboxLoadErrors } from './ApprovalsTab.loadErrors'
import { InboxToolbar } from './ApprovalsTab.toolbar'
import { useApprovalInbox } from './use-approval-inbox'
import { useApproveProposal } from './use-approve-proposal'
import { useRejectProposal } from './use-reject-proposal'
import { BatchSkippedNotice, ConfirmWarningDialog, useWarningConfirmation } from './ApprovalsTab.warnings'
import { useProposalDecisionPalette } from '../use-proposal-decision-actions'
import { useApprovalRows } from './use-batch-approval'
import { ApprovalsEmptyState, ApprovalsHistoryFilters } from './ApprovalsTab.historyFilters'
import { ApprovalsHistoryPaging } from './ApprovalsTab.historyPaging'
import { useApprovalHistoryFilters } from './use-approval-history-filters'
import { RejectProposalDialog } from './RejectProposalDialog'
import { AgentLoadingState } from '@/components/agent/agent-tab-parts'

interface ApprovalsTabProps {
  onSelectTraceId?: (traceId: string) => void
}

export function ApprovalsTab({
  onSelectTraceId,
}: ApprovalsTabProps) {
  const history = useApprovalHistoryFilters()
  const pendingOnly = !history.state.showAll
  const setPendingOnly = (value: boolean) => history.setShowAll(!value)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  useEffect(() => { void ensureNamespaceLoaded('agent') }, [])

  const inbox = useApprovalInbox(pendingOnly, history.filters)
  const { proposals, flatRows, isLoading, isError, proposalsError } = inbox
  const { approveMutation, handleApprove, handleComplete, completingId } = useApproveProposal(proposals)
  const confirmation = useWarningConfirmation(handleApprove)
  const { rejectingProposal, setRejectingProposal, rejectMutation, handleConfirmReject } = useRejectProposal()

  useProposalDecisionPalette(proposals, confirmation.requestApprove, setRejectingProposal, handleComplete)

  const refetch = () => {
    batch.resetFailures()
    inbox.refetch()
  }

  const { rows: displayRows, batch, canBatch } = useApprovalRows(flatRows, pendingOnly)

  const showEmptyInboxState =
    !isLoading &&
    !isError &&
    displayRows.length === 0 &&
    !(pendingOnly && proposalsError)
  return (
    <div className="space-y-6" data-testid="approvals-tab">
      <InboxToolbar pendingOnly={pendingOnly} onPendingOnlyChange={setPendingOnly} onRefresh={refetch} />

      <ApprovalsHistoryFilters history={history} />

      {/* Loading state */}
      {isLoading && <AgentLoadingState />}

      <InboxLoadErrors pendingOnly={pendingOnly} inbox={inbox} onRefetch={refetch} />

      {showEmptyInboxState && (
        <ApprovalsEmptyState filtered={history.isFiltering} />
      )}

      <BatchSelectionBar batch={batch} />
      <BatchSkippedNotice skipped={batch.skipped} />

      <ApprovalsHistoryPaging query={inbox.historyQuery} active={!pendingOnly}>
        {/* Proposal Cards */}
        {!isLoading && !isError && displayRows.length > 0 && (
          <div
            className="space-y-4"
            data-testid={pendingOnly ? 'triage-inbox-list' : 'proposals-list'}
          >
            <ApprovalsRows
              rows={displayRows}
              batch={batch}
              canBatch={canBatch}
              expandedId={expandedId}
              approve={approveMutation}
              onExpandedChange={setExpandedId}
              onApprove={confirmation.requestApprove}
              onReject={setRejectingProposal}
              completingId={completingId}
              onComplete={handleComplete}
              onSelectTraceId={onSelectTraceId}
            />
          </div>
        )}
      </ApprovalsHistoryPaging>

      <ConfirmWarningDialog {...confirmation.dialog} />

      {/* Reject reason dialog */}
      <RejectProposalDialog
        proposal={rejectingProposal}
        onOpenChange={(open) => !open && setRejectingProposal(null)}
        onConfirm={handleConfirmReject}
        isPending={rejectMutation.isPending}
      />
    </div>
  )
}
