import type { AgentPolicyRule } from '@/api/agent-policy'

/** Rules no assistant path asks for: a switch for them would change nothing. */
const UNUSED_ACTION_TYPES: ReadonlySet<string> = new Set([
  'document.sort',
  'import.apply',
  'sales_order.apply_discount',
  'workshop_order.read',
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
    .filter((rule) => !UNUSED_ACTION_TYPES.has(rule.action_type))
    .map((rule) => ({ rule, label: labelFor(rule.action_type) }))
    .sort((left, right) => left.label.localeCompare(right.label, locale))
  return {
    adjustable: rows.filter(({ rule }) => !rule.manual_only),
    manualOnly: rows.filter(({ rule }) => rule.manual_only),
  }
}
