import type { TFunction } from 'i18next'
import { ArrowLeftRight, CheckCheck, X } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionChild, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

/** The group of line proposals of one order, as the actions see it. */
export type AgentProposalBatchGroup = { key: string; label: string; ids: string[] }

/** What can be approved in bulk right now: the ids the member ticked and the groups on screen. */
export type AgentProposalBatchRecord = { selection: string[]; groups: AgentProposalBatchGroup[] }

export type AgentProposalBatchContext = {
  approve: (ids: string[]) => void | Promise<void>
  clearSelection: () => void
}

export type AgentProposalBatchDefinition = EntityActionDefinition<
  AgentProposalBatchRecord,
  AgentProposalBatchContext
>

export const AGENT_PROPOSAL_BATCH_SELECTION_SEGMENT = 'selection'

/** The child id for the ticked proposals (`selection`) or for one order group. */
export function agentProposalBatchChildId(segment: string): string {
  return `${ENTITY_ACTION_IDS.agentProposalBatchApprove}.${sanitizeActionIdSegment(segment)}`
}

/** `agentProposal.batchApprove`: one batch-apply request; the same definition drives the page buttons and Cmd+K. */
export function createAgentProposalBatchActions(
  t: TFunction<'agent'>,
): AgentProposalBatchDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.agentProposalBatchApprove,
      kind: 'run',
      label: t('approvals.batch.approveAction'),
      icon: CheckCheck,
      isAllowed: (access) => can(access, 'agent.proposal.apply'),
      isEnabled: (record) => record.selection.length > 0 || record.groups.length > 0,
      children: (record): EntityActionChild<AgentProposalBatchRecord, AgentProposalBatchContext>[] => [
        ...(record.selection.length > 0
          ? [
              {
                id: agentProposalBatchChildId(AGENT_PROPOSAL_BATCH_SELECTION_SEGMENT),
                label: t('approvals.batch.approveSelected', { count: record.selection.length }),
                run: (_record: AgentProposalBatchRecord, context: AgentProposalBatchContext) =>
                  context.approve(record.selection),
              },
            ]
          : []),
        ...record.groups.map((group) => ({
          id: agentProposalBatchChildId(group.key),
          label: t('approvals.batch.approveGroupOption', {
            order: group.label,
            count: group.ids.length,
          }),
          run: (_record: AgentProposalBatchRecord, context: AgentProposalBatchContext) =>
            context.approve(group.ids),
        })),
      ],
      run: () => undefined,
    },
    {
      id: ENTITY_ACTION_IDS.agentProposalClearSelection,
      kind: 'run',
      label: t('approvals.batch.clearSelection'),
      icon: X,
      isAllowed: (access) => can(access, 'agent.proposal.apply'),
      isEnabled: (record) => record.selection.length > 0,
      run: (_record, context) => context.clearSelection(),
    },
  ]
}

export type AgentProposalSwitchSiteRecord = { id: string; siteId: string; siteName: string | null }

export type AgentProposalSwitchSiteContext = { switchSite: (siteId: string) => void }

/** `agentProposal.switchSite`: switches the active site to the one that owns the proposal's order (AUT-2324). */
export function createAgentProposalSwitchSiteAction(
  t: TFunction<'agent'>,
  siteName: string | null,
): EntityActionDefinition<AgentProposalSwitchSiteRecord, AgentProposalSwitchSiteContext> {
  return {
    id: ENTITY_ACTION_IDS.agentProposalSwitchSite,
    kind: 'run',
    label: t('approvals.switchSite', { site: siteName ?? '' }),
    icon: ArrowLeftRight,
    isAllowed: (access) => can(access, 'agent.proposal.apply'),
    isEnabled: () => true,
    run: (record, { switchSite }) => switchSite(record.siteId),
  }
}
