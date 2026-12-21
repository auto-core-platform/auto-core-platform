import { isLockedOrderProposal } from './proposal-reason'
import type { AgentProposal } from '@/api/agent-proposals'

const LINE_ACTIONS = new Set(['workshop_order.add_line', 'workshop_order.propose_line'])

export const isLineProposal = (proposal: AgentProposal) =>
  LINE_ACTIONS.has(proposal.action_type)

/** The order of the proposal belongs to another site than the active one (AUT-2221). */
export const isOtherSiteProposal = (proposal: AgentProposal) =>
  proposal.workshop_order_summary?.in_active_site === false

/** The target action is closed to the caller's role: the card stays visible, approval is blocked (AUT-2792). */
export const isRoleBlockedProposal = (proposal: AgentProposal) =>
  Boolean(proposal.approval_blocked_code)

/** Approving is not possible from here: order of another site, order no longer editable, or action closed to the role. */
export const isApprovalBlocked = (proposal: AgentProposal) =>
  isOtherSiteProposal(proposal) || isLockedOrderProposal(proposal) || isRoleBlockedProposal(proposal)

/** A proposal the supervisor may approve in bulk: pending, not reserved for a human, in the active site. */
export const isBatchApprovable = (proposal: AgentProposal) =>
  proposal.status === 'PENDING' &&
  proposal.tier !== 'HUMAN_ONLY' &&
  !isApprovalBlocked(proposal)

export interface ProposalGroup {
  /** The workshop order id. */
  key: string
  proposals: AgentProposal[]
  summary: AgentProposal['workshop_order_summary']
}

const orderKey = (proposal: AgentProposal) =>
  proposal.workshop_order_summary?.id ?? proposal.effective_summary?.target_id ?? null

type ProposalRow = { type: 'proposal'; proposal: AgentProposal }
const isProposalRow = (row: { type: string }): row is ProposalRow => row.type === 'proposal'

export type GroupedRow<TOther> = { type: 'group'; group: ProposalGroup } | ProposalRow | TOther

/**
 * Collects open line proposals of the same workshop order into one group at the position of the
 * first one. A single line stays a plain card.
 */
export function groupLineProposals<TOther extends { type: string }>(
  rows: Array<ProposalRow | TOther>,
): Array<GroupedRow<TOther>> {
  const keyOf = (row: ProposalRow) => (isLineProposal(row.proposal) ? orderKey(row.proposal) : null)
  const byOrder = new Map<string, AgentProposal[]>()
  for (const row of rows) {
    if (!isProposalRow(row)) continue
    const key = keyOf(row)
    if (key) byOrder.set(key, [...(byOrder.get(key) ?? []), row.proposal])
  }

  const emitted = new Set<string>()
  return rows.flatMap((row): Array<GroupedRow<TOther>> => {
    const key = isProposalRow(row) ? keyOf(row) : null
    const members = key ? byOrder.get(key) : undefined
    if (!key || !members || members.length < 2) return [row]
    if (emitted.has(key)) return []
    emitted.add(key)
    return [
      {
        type: 'group',
        group: {
          key,
          proposals: members,
          summary: members.find((m) => m.workshop_order_summary)?.workshop_order_summary ?? null,
        },
      },
    ]
  })
}
