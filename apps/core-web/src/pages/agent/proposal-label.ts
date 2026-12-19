import type { TFunction } from 'i18next'

import type { AgentProposal } from '@/api/agent-proposals'
import { proposedLineTitle } from './components/ApprovalsTab.proposedLines'
import { resolveActionLabel } from './agent-action-label'
import { isLineProposal } from './proposal-groups'

/** The card's title: the position for line proposals ("Arbeit: Filter · € 38,40"), else the action label. */
export function proposalTitle(t: TFunction<'agent'>, proposal: AgentProposal): string {
  const orderNumber = proposal.workshop_order_summary?.order_number
  return isLineProposal(proposal)
    ? proposedLineTitle(t, (proposal.payload_json ?? {}) as Record<string, unknown>)
    : resolveActionLabel(t, proposal.action_type, orderNumber)
}

/** Strg+K entry text: card title plus order, customer and plate, so entries of one order stay apart. */
export function proposalPaletteLabel(t: TFunction<'agent'>, proposal: AgentProposal): string {
  const summary = proposal.workshop_order_summary
  return [
    proposalTitle(t, proposal),
    summary?.order_number,
    summary?.customer_name,
    summary?.vehicle_registration,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Palette labels for a proposal list; identical texts get a short id suffix so no two entries read the same. */
export function proposalPaletteItems(t: TFunction<'agent'>, proposals: readonly AgentProposal[]) {
  const labels = proposals.map((proposal) => proposalPaletteLabel(t, proposal))
  return proposals.map((proposal, index) => ({
    key: proposal.id,
    label:
      labels.filter((label) => label === labels[index]).length > 1
        ? `${labels[index]} · #${proposal.id.slice(0, 4)}`
        : labels[index],
  }))
}
