import type { AgentPolicyRule } from '@/api/agent-policy'

/** Rules that are not listed, because a switch for them would not do what the page says. */
const UNLISTED_ACTION_TYPES: ReadonlySet<string> = new Set([
  // No assistant path asks for these.
  'document.sort',
  'import.apply',
  'sales_order.apply_discount',
  'workshop_order.read',
  // Sent by the mechanic's tablet: off would not stop findings, only block their approval.
  'workshop_order.mechanic_finding',
  // REST compatibility only: an automatic submission is refused, so it never runs without approval.
  'workshop_order.add_line',
])

/** `auto` is only reachable through the API; the page shows it and offers the two safer choices. */
export type AgentRuleChoice = 'off' | 'propose' | 'auto'

export function agentRuleChoice(rule: Pick<AgentPolicyRule, 'enabled' | 'tier'>): AgentRuleChoice {
  if (!rule.enabled || rule.tier === 'HUMAN_ONLY') return 'off'
  return rule.tier === 'AUTO' ? 'auto' : 'propose'
}

export type AgentRuleRow = { rule: AgentPolicyRule; label: string }

/** Rows with a plain-language name, sorted by it, split into changeable and manual-only. */
export function groupAgentRules(
  rules: readonly AgentPolicyRule[],
  labelFor: (actionType: string) => string,
  locale: string,
): { adjustable: AgentRuleRow[]; manualOnly: AgentRuleRow[] } {
  const rows = rules
    .filter((rule) => !UNLISTED_ACTION_TYPES.has(rule.action_type))
    .map((rule) => ({ rule, label: labelFor(rule.action_type) }))
    .sort((left, right) => left.label.localeCompare(right.label, locale))
  return {
    adjustable: rows.filter(({ rule }) => !rule.manual_only),
    manualOnly: rows.filter(({ rule }) => rule.manual_only),
  }
}
