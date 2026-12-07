import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useBatchApplyAgentProposals, type AgentProposal } from '@/api/agent-proposals'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import {
  createAgentProposalBatchActions,
  type AgentProposalBatchContext,
  type AgentProposalBatchRecord,
} from '@/features/actions/agent-proposal-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { useActionAccess } from '@/features/actions/use-action-access'
import { getErrorMessage } from '@/lib/error-utils'
import { can } from '@/access/access'
import {
  groupLineProposals,
  isBatchApprovable,
  type GroupedRow,
  type ProposalGroup,
} from '../proposal-groups'

/** The server sends English text; the card shows localized copy for the known cases, never the raw message. */
function failureReason(error: string | undefined, t: TFunction<'agent'>): string {
  if (error && /cannot be approved/i.test(error)) return t('approvals.batch.reasonNotPending')
  if (error && /HUMAN_ONLY/.test(error)) return t('approvals.batch.reasonHumanOnly')
  return t('approvals.batch.unknownError')
}

const EMPTY_RETAINED: ReadonlyMap<string, AgentProposal> = new Map()

const orderLabel = (group: ProposalGroup) =>
  group.summary?.order_number ?? group.key.slice(0, 8)

/**
 * Selection, bulk approval and per-card failures of the pending list. HUMAN_ONLY and
 * non-pending proposals are never selectable and never sent.
 */
export function useBatchApproval(
  proposals: AgentProposal[],
  groups: ProposalGroup[],
  enabled: boolean,
) {
  const { t } = useTranslation('agent')
  const access = useActionAccess()
  const { mutateAsync, isPending } = useBatchApplyAgentProposals()
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map())
  // The server marks a failed proposal FAILED, so the next PENDING reload drops it: keep the card until dismissed.
  const [retained, setRetained] = useState<ReadonlyMap<string, AgentProposal>>(new Map())

  const approvableIds = useMemo(
    () => new Set(proposals.filter(isBatchApprovable).map((proposal) => proposal.id)),
    [proposals],
  )
  // Cards that left the list (approved, rejected, expired) drop out of the selection.
  const selection = useMemo(
    () => (enabled ? [...picked].filter((id) => approvableIds.has(id)) : []),
    [picked, approvableIds, enabled],
  )

  const toggle = useCallback((id: string, checked: boolean) => {
    setPicked((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const clear = useCallback(() => setPicked(new Set()), [])
  const resetFailures = useCallback(() => {
    setFailures(new Map())
    setRetained(new Map())
  }, [])
  useEffect(() => {
    if (!enabled) resetFailures()
  }, [enabled, resetFailures])

  const approve = useCallback(
    async (ids: string[]) => {
      const sendable = ids.filter((id) => approvableIds.has(id))
      if (sendable.length === 0 || isPending) return
      try {
        const results = await mutateAsync(sendable)
        const failed = results.filter((result) => result.status === 'failed')
        const appliedIds = results
          .filter((result) => result.status === 'applied')
          .map((result) => result.id)
        const failedIds = new Set(failed.map((result) => result.id))
        setFailures(
          new Map(failed.map((result) => [result.id, failureReason(result.error, t)])),
        )
        setRetained(
          new Map(
            proposals
              .filter((proposal) => failedIds.has(proposal.id))
              .map((proposal) => [proposal.id, { ...proposal, status: 'FAILED' }]),
          ),
        )
        setPicked((current) => new Set([...current].filter((id) => !appliedIds.includes(id))))
        const message = t('approvals.batch.result', {
          applied: appliedIds.length,
          failed: failed.length,
        })
        if (failed.length > 0) toast.error(message)
        else toast.success(message)
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, t('approvals.batch.requestError')))
      }
    },
    [approvableIds, proposals, mutateAsync, isPending, t],
  )

  const definitions = useMemo(() => createAgentProposalBatchActions(t), [t])
  const record = useMemo<AgentProposalBatchRecord>(
    () => ({
      selection,
      groups: enabled
        ? groups.map((group) => ({
            key: group.key,
            label: orderLabel(group),
            ids: group.proposals.filter(isBatchApprovable).map((proposal) => proposal.id),
          })).filter((group) => group.ids.length > 0)
        : [],
    }),
    [selection, groups, enabled],
  )
  const runContext = useMemo<AgentProposalBatchContext>(
    () => ({ approve, clearSelection: clear }),
    [approve, clear],
  )

  useEffect(() => {
    const items = mapRegistryActionsToPalette(definitions, access, record, runContext, () =>
      t('approvals.batch.paletteDescription'),
    )
    publishSelectionPaletteSection(
      items.length > 0 ? { heading: t('approvals.batch.heading'), items } : null,
    )
    return () => publishSelectionPaletteSection(null)
  }, [definitions, access, record, runContext, t])

  return {
    access,
    definitions,
    record,
    runContext,
    selection: new Set(selection) as ReadonlySet<string>,
    toggle,
    clear,
    failures,
    retained: enabled ? retained : EMPTY_RETAINED,
    resetFailures,
    isPending,
  }
}

type ProposalRow = { type: 'proposal'; proposal: AgentProposal }

/** The inbox rows with order groups (pending view only) and the bulk approval state of them. */
export function useApprovalRows<TOther extends { type: string }>(
  flatRows: Array<ProposalRow | TOther>,
  pendingOnly: boolean,
) {
  const groups = useMemo(
    () =>
      (pendingOnly ? groupLineProposals(flatRows) : []).flatMap((row) =>
        row.type === 'group' ? [(row as { group: ProposalGroup }).group] : [],
      ),
    [flatRows, pendingOnly],
  )
  const proposals = useMemo(
    () => flatRows.flatMap((row) => (row.type === 'proposal' ? [(row as ProposalRow).proposal] : [])),
    [flatRows],
  )
  const batch = useBatchApproval(proposals, groups, pendingOnly)
  const rows = useMemo<Array<GroupedRow<TOther>>>(() => {
    if (!pendingOnly) return flatRows
    const shown = new Set(proposals.map((proposal) => proposal.id))
    const kept = [...batch.retained.values()]
      .filter((proposal) => !shown.has(proposal.id))
      .map((proposal) => ({ type: 'proposal' as const, proposal }))
    return groupLineProposals<TOther>([...flatRows, ...kept])
  }, [flatRows, proposals, batch.retained, pendingOnly])
  return { rows, batch, canBatch: pendingOnly && can(batch.access, 'agent.proposal.apply') }
}
