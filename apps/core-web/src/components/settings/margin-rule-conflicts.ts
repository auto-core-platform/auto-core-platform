import type { MarginRule } from '@/api/types'

type RuleScope = Pick<
  MarginRule,
  'id' | 'priority' | 'brand_id' | 'revenue_group_id' | 'cost_min' | 'cost_max' | 'is_active'
>

const toNumber = (value: number | string | null | undefined): number | null =>
  value == null ? null : Number(value)

/** True when every cost the later rule can match is already matched by the earlier one (cost_min <= cost < cost_max). */
function covers(earlier: RuleScope, later: RuleScope): boolean {
  if (earlier.brand_id != null && earlier.brand_id !== later.brand_id) return false
  if (earlier.revenue_group_id != null && earlier.revenue_group_id !== later.revenue_group_id) {
    return false
  }
  const earlierMin = toNumber(earlier.cost_min)
  const earlierMax = toNumber(earlier.cost_max)
  const laterMin = toNumber(later.cost_min)
  const laterMax = toNumber(later.cost_max)
  if (earlierMin != null && (laterMin == null || laterMin < earlierMin)) return false
  if (earlierMax != null && (laterMax == null || laterMax > earlierMax)) return false
  return true
}

/**
 * Maps the id of every active rule that can never win to the rule that wins instead.
 * Evaluation order: priority ascending, then list order (same as the API).
 */
export function findShadowedRules<T extends RuleScope & { name: string }>(
  rules: readonly T[],
): Map<string, T> {
  const ordered = rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => rule.is_active)
    .sort((a, b) => a.rule.priority - b.rule.priority || a.index - b.index)
    .map(({ rule }) => rule)
  const shadowed = new Map<string, T>()
  ordered.forEach((rule, position) => {
    const winner = ordered.slice(0, position).find((earlier) => covers(earlier, rule))
    if (winner) shadowed.set(rule.id, winner)
  })
  return shadowed
}

/** Priorities used by several rules (the order between them would be arbitrary). */
export function findDuplicatePriorities(rules: readonly Pick<MarginRule, 'priority'>[]): Set<number> {
  const seen = new Set<number>()
  const duplicates = new Set<number>()
  for (const { priority } of rules) {
    if (seen.has(priority)) duplicates.add(priority)
    seen.add(priority)
  }
  return duplicates
}
