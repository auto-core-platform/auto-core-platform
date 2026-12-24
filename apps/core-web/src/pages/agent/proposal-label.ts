import type { TFunction } from 'i18next'

import type { AgentProposal } from '@/api/agent-proposals'
import { proposedLineTitle } from './components/ApprovalsTab.proposedLines'
import { resolveActionLabel } from './agent-action-label'
import { isLineProposal } from './proposal-groups'

/**
 * Title for a proposal: the position ("Arbeit: Filter · € 38,40") for line proposals, else the action label.
 * Differs from an ungrouped card, which shows "Position zu WO-… hinzufügen": the palette names position and amount.
 */
export function proposalTitle(t: TFunction<'agent'>, proposal: AgentProposal): string {
  return isLineProposal(proposal)
    ? proposedLineTitle(t, (proposal.payload_json ?? {}) as Record<string, unknown>)
    : resolveActionLabel(t, proposal.action_type)
}

const newRecordName = (proposal: AgentProposal): string => {
  const fields = (proposal.payload_json as { fields?: Record<string, unknown> } | null)?.fields ?? {}
  return [fields.company_name, fields.first_name, fields.last_name, fields.make, fields.model, fields.plate]
    .filter((value) => typeof value === 'string' && value)
    .join(' ')
}

/** Title plus the record it concerns: "Fahrzeug aktualisieren · VW Golf · W-1". */
export function proposalRecordName(t: TFunction<'agent'>, proposal: AgentProposal): string {
  const context = proposal.subject_context
  const record = context?.vehicle?.label ?? context?.customer?.label ?? newRecordName(proposal)
  return [proposalTitle(t, proposal), record].filter(Boolean).join(' · ')
}

/** Second line of a Strg+K entry: order, customer and plate. */
export function proposalPaletteContext(proposal: AgentProposal): string {
  const summary = proposal.workshop_order_summary
  return [summary?.order_number, summary?.customer_name, summary?.vehicle_registration]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Palette entries for a proposal list: title as label, order · customer · plate as description.
 * Entries whose visible text still matches get an id suffix on the description line (4 characters, longer if that still collides).
 */
export function proposalPaletteItems(t: TFunction<'agent'>, proposals: readonly AgentProposal[]) {
  const items = proposals.map((proposal) => ({
    key: proposal.id,
    label: proposalTitle(t, proposal),
    description: proposalPaletteContext(proposal),
  }))
  const textOf = (item: { label: string; description: string }) => `${item.label}\n${item.description}`
  const duplicated = (item: (typeof items)[number]) =>
    items.filter((other) => textOf(other) === textOf(item)).length > 1
  const withSuffix = (length: number) =>
    items.map((item) => (duplicated(item) ? { ...item, description: [item.description, `#${item.key.slice(0, length)}`].filter(Boolean).join(' · ') } : item))
  for (const length of [4, 8]) {
    const candidate = withSuffix(length)
    if (new Set(candidate.map(textOf)).size === candidate.length) return candidate
  }
  return withSuffix(Number.MAX_SAFE_INTEGER)
}
