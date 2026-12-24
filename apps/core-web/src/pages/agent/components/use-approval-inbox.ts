import { useMemo } from 'react'

import { useAgentProposals, useAgentProposalsByIds, type AgentProposal } from '@/api/agent-proposals'
import {
  useAgentSupervisionTriage,
  type AgentSupervisionTriageItem,
} from '@/api/agent-supervision-triage'
import { useTriageSeenPalette } from './use-triage-seen'

type DisplayRow =
  | { type: 'proposal'; proposal: AgentProposal }
  | { type: 'triage'; item: AgentSupervisionTriageItem }

/** The data of the approvals inbox: the triage queue (pending view) or the proposal history. */
export function useApprovalInbox(pendingOnly: boolean, filters: Parameters<typeof useAgentProposals>[0]) {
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
  useTriageSeenPalette(triageItems, pendingOnly)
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

  const allProposalsQuery = useAgentProposals(filters, !pendingOnly)

  const {
    data: proposalsData,
    isLoading: proposalsLoading,
    isError: proposalsError,
    refetch: refetchProposals,
  } = pendingOnly ? pendingProposalsQuery : allProposalsQuery

  const proposals = useMemo(
    () => proposalsData?.data ?? [],
    [proposalsData?.data],
  )
  const proposalById = useMemo(
    () => new Map(proposals.map((proposal) => [proposal.id, proposal])),
    [proposals],
  )
  const isLoading = pendingOnly
    ? triageLoading || proposalsLoading
    : proposalsLoading
  const isError = pendingOnly ? triageError : proposalsError

  const refetch = () => {
    void refetchProposals()
    if (pendingOnly) {
      void refetchTriage()
    }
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

  return {
    historyQuery: allProposalsQuery,
    proposals,
    flatRows,
    isLoading,
    isError,
    triageError,
    triagePageError,
    proposalsError,
    fetchMoreTriage,
    refetchTriage,
    refetchProposals,
    refetch,
  }
}
