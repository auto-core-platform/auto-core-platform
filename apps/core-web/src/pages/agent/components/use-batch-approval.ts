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
import { hasProposalWarnings } from '../agent-proposal-warnings'
import { expiringSoonFirst } from '../proposal-expiry'
import { useReasonLocalizer, type ReasonLocalizer } from '../proposal-reason'
import { loadSettledProposalMessage } from '../settled-proposal'
import { useEstimateFollowUp } from './use-estimate-follow-up'

function failureReason(
  result: { error?: string; error_code?: string },
  t: TFunction<'agent'>,
  localize: ReasonLocalizer,
): string {
  const known = localize(result.error_code, result.error)
  if (known) return known
  if (result.error_code === 'AGENT_PROPOSAL_MANUAL_ONLY') return t('approvals.batch.reasonHumanOnly')
  if (result.error && /cannot be approved/i.test(result.error)) return t('approvals.batch.reasonNotPending')
  if (result.error && /HUMAN_ONLY/.test(result.error)) return t('approvals.batch.reasonHumanOnly')
  return t('approvals.batch.unknownError')
}

const EMPTY_RETAINED: ReadonlyMap<string, AgentProposal> = new Map()

const orderLabel = (group: ProposalGroup) =>
  group.summary?.order_number ?? group.key.slice(0, 8)

type BatchResult = Awaited<ReturnType<ReturnType<typeof useBatchApplyAgentProposals>['mutateAsync']>>

/**
 * Splits a batch answer into applied ids, ids someone else had already decided, per-card
 * reasons and the failed cards (shown as FAILED, like the server stores them). A decided
 * proposal did not fail: the server keeps its real status, so its card is not retained.
 */
function settleBatch(
  results: BatchResult,
  proposals: AgentProposal[],
  t: TFunction<'agent'>,
  localize: ReasonLocalizer,
) {
  const refused = results.filter((result) => result.status === 'failed')
  const isDecided = (result: BatchResult[number]) => result.error_code === 'AGENT_PROPOSAL_ALREADY_DECIDED'
  const failed = refused.filter((result) => !isDecided(result))
  const failedIds = new Set(failed.map((result) => result.id))
  return {
    appliedIds: results.filter((result) => result.status === 'applied').map((result) => result.id),
    decidedIds: refused.filter(isDecided).map((result) => result.id),
    failures: new Map(failed.map((result) => [result.id, failureReason(result, t, localize)])),
    retained: new Map(
      proposals
        .filter((proposal) => failedIds.has(proposal.id))
        .map((proposal) => [proposal.id, { ...proposal, status: 'FAILED' as const }]),
    ),
  }
}

/** Names who decided first and how ("Bereits genehmigt von …"); equal answers share one toast. */
async function announceDecided(ids: string[], t: TFunction<'agent'>, localize: ReasonLocalizer) {
  const messages = await Promise.all(ids.map((id) => loadSettledProposalMessage(id, t, localize)))
  for (const message of new Set(messages.map((entry) => entry ?? t('approvals.batch.reasonNotPending')))) {
    toast.error(message)
  }
}

/** The count toast; nothing to count when every id had already been decided. */
function announceResult(applied: number, failed: number, t: TFunction<'agent'>) {
  if (applied === 0 && failed === 0) return
  const message = t('approvals.batch.result', { applied, failed })
  if (failed > 0) toast.error(message)
  else toast.success(message)
}

/**
 * The result toast of a bulk approval, then the estimate follow-up of each order that got
 * lines, then who was faster for the proposals someone else had decided.
 */
function useBatchAnnouncement() {
  const { t } = useTranslation('agent')
  const localize = useReasonLocalizer()
  const { announceBatch } = useEstimateFollowUp()
  return useCallback(
    (settled: ReturnType<typeof settleBatch>, proposals: AgentProposal[]) => {
      announceResult(settled.appliedIds.length, settled.failures.size, t)
      announceBatch(settled.appliedIds, proposals)
      void announceDecided(settled.decidedIds, t, localize)
    },
    [t, localize, announceBatch],
  )
}

/** Failed cards of the last bulk approval; the server drops them from PENDING, so they are kept until reset. */
function useBatchFailures(enabled: boolean) {
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map())
  const [retained, setRetained] = useState<ReadonlyMap<string, AgentProposal>>(new Map())
  const set = useCallback(
    (next: { failures: ReadonlyMap<string, string>; retained: ReadonlyMap<string, AgentProposal> }) => {
      setFailures(next.failures)
      setRetained(next.retained)
    },
    [],
  )
  const reset = useCallback(() => {
    setFailures(new Map())
    setRetained(new Map())
  }, [])
  useEffect(() => {
    if (!enabled) reset()
  }, [enabled, reset])
  return { failures, retained: enabled ? retained : EMPTY_RETAINED, set, reset }
}

/** The picked cards of the pending list; only approvable ones count. */
function useBatchSelection(proposals: AgentProposal[], enabled: boolean) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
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
  return { approvableIds, selection, setPicked, toggle, clear }
}

/** The proposals a bulk approval leaves out: a warning needs a conscious decision per card. */
function useSkippedWithWarning(proposals: AgentProposal[], approvableIds: ReadonlySet<string>) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  const split = useCallback(
    (wanted: string[]) => {
      const warned = new Set(proposals.filter(hasProposalWarnings).map((proposal) => proposal.id))
      const skippedIds = wanted.filter((id) => warned.has(id))
      setIds(new Set(skippedIds))
      return { skippedIds, sendable: wanted.filter((id) => !warned.has(id)) }
    },
    [proposals],
  )
  const reset = useCallback(() => setIds(new Set()), [])
  // A card decided in the meantime drops out of the notice.
  const skipped = useMemo(
    () => proposals.filter((proposal) => ids.has(proposal.id) && approvableIds.has(proposal.id)),
    [proposals, ids, approvableIds],
  )
  return { split, skipped, reset }
}

/** The registry actions of the bulk approval, offered in Cmd+K while there is something to approve. */
function useBatchActions({
  access,
  selection,
  groups,
  enabled,
  approve,
  clear,
}: {
  access: ReturnType<typeof useActionAccess>
  selection: string[]
  groups: ProposalGroup[]
  enabled: boolean
  approve: AgentProposalBatchContext['approve']
  clear: () => void
}) {
  const { t } = useTranslation('agent')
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

  return { definitions, record, runContext }
}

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
  const localize = useReasonLocalizer()
  const access = useActionAccess()
  const { mutateAsync, isPending } = useBatchApplyAgentProposals()
  const announce = useBatchAnnouncement()
  const failureState = useBatchFailures(enabled)
  const setFailureState = failureState.set

  const { approvableIds, selection, setPicked, toggle, clear } = useBatchSelection(proposals, enabled)
  const { split, skipped, reset: resetSkipped } = useSkippedWithWarning(proposals, approvableIds)
  const approve = useCallback(
    async (ids: string[]) => {
      const wanted = ids.filter((id) => approvableIds.has(id))
      if (wanted.length === 0 || isPending) return
      const { sendable, skippedIds } = split(wanted)
      setPicked((current) => new Set([...current].filter((id) => !skippedIds.includes(id))))
      if (sendable.length === 0) return
      try {
        const results = await mutateAsync(sendable)
        const settled = settleBatch(results, proposals, t, localize)
        setFailureState(settled)
        const done = new Set([...settled.appliedIds, ...settled.decidedIds])
        setPicked((current) => new Set([...current].filter((id) => !done.has(id))))
        announce(settled, proposals)
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, t('approvals.batch.requestError')))
      }
    },
    [approvableIds, proposals, mutateAsync, isPending, setFailureState, setPicked, split, t, localize, announce],
  )

  const { definitions, record, runContext } = useBatchActions({ access, selection, groups, enabled, approve, clear })

  return {
    access,
    definitions,
    record,
    runContext,
    selection: new Set(selection) as ReadonlySet<string>,
    toggle,
    clear,
    failures: failureState.failures,
    retained: failureState.retained,
    resetFailures: () => {
      failureState.reset()
      resetSkipped()
    },
    skipped: enabled ? skipped : [],
    isPending,
  }
}

type ProposalRow = { type: 'proposal'; proposal: AgentProposal }

/** The inbox rows with order groups (pending view only) and the bulk approval state of them. */
export function useApprovalRows<TOther extends { type: string }>(
  unsortedRows: Array<ProposalRow | TOther>,
  pendingOnly: boolean,
) {
  const flatRows = useMemo(() => expiringSoonFirst(unsortedRows), [unsortedRows])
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
