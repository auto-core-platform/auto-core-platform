import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  useAgentProposals,
  useAgentProposalsByIds,
  useRejectAgentProposal,
} from '@/api/agent-proposals'
import type { AgentProposal } from '@/api/agent-proposals'
import {
  useAgentSupervisionTriage,
  type AgentSupervisionTriageItem,
} from '@/api/agent-supervision-triage'
import { BatchSelectionBar } from './ApprovalsTab.groups'
import { ApprovalsRows } from './ApprovalsTab.rows'
import { useApproveProposal } from './use-approve-proposal'
import { useProposalDecisionPalette } from '../use-proposal-decision-actions'
import { useApprovalRows } from './use-batch-approval'
import { ApprovalsEmptyState, ApprovalsHistoryFilters } from './ApprovalsTab.historyFilters'
import { ApprovalsHistoryCount, ApprovalsHistoryLoadMore } from './ApprovalsTab.historyPaging'
import { useApprovalHistoryFilters } from './use-approval-history-filters'
import { loadSettledProposalMessage } from '../settled-proposal'
import { useReasonLocalizer } from '../proposal-reason'
import { RejectProposalDialog } from './RejectProposalDialog'
import { AgentLoadingState } from '@/components/agent/agent-tab-parts'

interface ApprovalsTabProps {
  onSelectTraceId?: (traceId: string) => void
}

type DisplayRow =
  | { type: 'proposal'; proposal: AgentProposal }
  | { type: 'triage'; item: AgentSupervisionTriageItem }

export function ApprovalsTab({
  onSelectTraceId,
}: ApprovalsTabProps) {
  const history = useApprovalHistoryFilters()
  const pendingOnly = !history.state.showAll
  const setPendingOnly = (value: boolean) => history.setShowAll(!value)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [rejectingProposal, setRejectingProposal] =
    useState<AgentProposal | null>(null)

  const { t } = useTranslation('agent')

  useEffect(() => { void ensureNamespaceLoaded('agent') }, [])


  const {
    data: triageData,
    isLoading: triageLoading,
    isError: triageError,
    isFetchNextPageError: triagePageError,
    fetchNextPage: fetchMoreTriage,
    refetch: refetchTriage,
  } = useAgentSupervisionTriage({ limit: 50 }, pendingOnly)

  const triageItems = useMemo(
    () => triageData?.data ?? [],
    [triageData?.data],
  )
  const pendingApprovalIds = useMemo(
    () =>
      triageItems
        .filter((item) => item.kind === 'PENDING_APPROVAL')
        .map((item) => item.entity_id),
    [triageItems],
  )

  const pendingProposalsQuery = useAgentProposalsByIds(pendingApprovalIds, {
    status: 'PENDING',
    enabled: pendingOnly && pendingApprovalIds.length > 0,
  })

  const allProposalsQuery = useAgentProposals(history.filters, !pendingOnly)

  const {
    data: proposalsData,
    isLoading: proposalsLoading,
    isError: proposalsFailed,
    refetch: refetchProposals,
  } = pendingOnly ? pendingProposalsQuery : allProposalsQuery
  // A failed "load more" keeps the loaded history; the button below offers the retry.
  const proposalsError =
    proposalsFailed && !(!pendingOnly && allProposalsQuery.isFetchNextPageError)

  const { approveMutation, handleApprove } = useApproveProposal()
  const rejectMutation = useRejectAgentProposal()
  const localize = useReasonLocalizer()

  const proposals = useMemo(
    () => proposalsData?.data ?? [],
    [proposalsData?.data],
  )
  useProposalDecisionPalette(proposals, handleApprove, setRejectingProposal)
  const proposalById = useMemo(
    () => new Map(proposals.map((proposal) => [proposal.id, proposal])),
    [proposals],
  )

  const isLoading = pendingOnly
    ? triageLoading || proposalsLoading
    : proposalsLoading
  const isError = pendingOnly ? triageError : proposalsError

  const refetch = () => {
    batch.resetFailures()
    void refetchProposals()
    if (pendingOnly) {
      void refetchTriage()
    }
  }

  const retryTriagePagination = () => {
    if (triagePageError) {
      void fetchMoreTriage()
      return
    }
    void refetchTriage()
  }

  const flatRows = useMemo<DisplayRow[]>(() => (pendingOnly
    ? triageItems.flatMap((item): DisplayRow[] => {
        if (item.kind === 'PENDING_APPROVAL') {
          const proposal = proposalById.get(item.entity_id)
          return proposal ? [{ type: 'proposal', proposal }] : []
        }
        return [{ type: 'triage', item }]
      })
    : proposals.map((proposal) => ({ type: 'proposal' as const, proposal }))),
    [pendingOnly, triageItems, proposalById, proposals],
  )

  const { rows: displayRows, batch, canBatch } = useApprovalRows(flatRows, pendingOnly)

  const showEmptyInboxState =
    !isLoading &&
    !isError &&
    displayRows.length === 0 &&
    !(pendingOnly && proposalsError)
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

  return (
    <div className="space-y-6" data-testid="approvals-tab">
      {/* Filter and stats toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Button
            data-action-exempt="ui-state"
            type="button"
            variant={pendingOnly ? 'default' : 'outline'}
            size="sm"
            onClick={() => setPendingOnly(true)}
            data-testid="filter-pending-btn"
          >
            {t('approvals.pendingOnly')}
          </Button>
          <Button
            data-action-exempt="ui-state"
            type="button"
            variant={!pendingOnly ? 'default' : 'outline'}
            size="sm"
            onClick={() => setPendingOnly(false)}
            data-testid="filter-all-btn"
          >
            {t('approvals.showAll')}
          </Button>
        </div>

        <Button
          data-action-exempt="ui-state"
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => refetch()}
          className="text-muted-foreground hover:text-foreground"
          aria-label={t('common.refresh')}
        >
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          {t('common.refresh')}
        </Button>
      </div>

      <ApprovalsHistoryFilters history={history} />

      {/* Loading state */}
      {isLoading && <AgentLoadingState />}

      {/* Inbox load error */}
      {isError && (
        <div
          className="rounded-lg border border-destructive/30 bg-destructive/10 p-6 text-center"
          data-testid="approvals-error-state"
        >
          <p className="text-sm font-medium text-destructive">
            {pendingOnly
              ? t('approvals.triageLoadError')
              : t('common.error')}
          </p>
          <Button
            data-action-exempt="ui-state"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            className="mt-3 border-destructive/40 text-destructive hover:bg-destructive/15"
          >
            {t('common.retry')}
          </Button>
        </div>
      )}

      {pendingOnly && !triageError && triagePageError && (
        <div
          className="rounded-lg border border-warning/30 bg-warning/10 p-4 text-center"
          data-testid="approvals-triage-page-error-state"
        >
          <p className="text-sm font-medium text-warning">
            {t('approvals.triagePageLoadError')}
          </p>
          <Button
            data-action-exempt="ui-state"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => retryTriagePagination()}
            className="mt-3 border-warning/40 text-warning hover:bg-warning/15"
          >
            {t('common.retry')}
          </Button>
        </div>
      )}

      {pendingOnly && !triageError && proposalsError && (
        <div
          className="rounded-lg border border-warning/30 bg-warning/10 p-4 text-center"
          data-testid="approvals-proposals-error-state"
        >
          <p className="text-sm font-medium text-warning">
            {t('approvals.proposalsLoadError')}
          </p>
          <Button
            data-action-exempt="ui-state"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => refetchProposals()}
            className="mt-3 border-warning/40 text-warning hover:bg-warning/15"
          >
            {t('common.retry')}
          </Button>
        </div>
      )}

      {showEmptyInboxState && (
        <ApprovalsEmptyState filtered={history.isFiltering} />
      )}

      <BatchSelectionBar batch={batch} />

      {!pendingOnly && !isError && <ApprovalsHistoryCount query={allProposalsQuery} />}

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
            onApprove={handleApprove}
            onReject={setRejectingProposal}
            onSelectTraceId={onSelectTraceId}
          />
        </div>
      )}


      {!pendingOnly && !isError && <ApprovalsHistoryLoadMore query={allProposalsQuery} />}

      {/* Reject reason dialog */}
      <RejectProposalDialog
        open={Boolean(rejectingProposal)}
        onOpenChange={(open) => !open && setRejectingProposal(null)}
        onConfirm={handleConfirmReject}
        isPending={rejectMutation.isPending}
      />
    </div>
  )
}
