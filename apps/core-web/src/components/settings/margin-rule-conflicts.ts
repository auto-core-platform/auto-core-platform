import type { MarginRule } from '@/api/types'

type RuleScope = Pick<
  MarginRule,
  'id' | 'priority' | 'brand_id' | 'revenue_group_id' | 'cost_min' | 'cost_max' | 'is_active'
>

const toNumber = (value: number | string | null | undefined): number | null =>
  value == null ? null : Number(value)

const sameScope = (earlierId: number | null | undefined, laterId: number | null | undefined) =>
  earlierId == null || earlierId === laterId

const minCovers = (earlier: number | null, later: number | null) =>
  earlier == null || (later != null && later >= earlier)

const maxCovers = (earlier: number | null, later: number | null) =>
  earlier == null || (later != null && later <= earlier)

/** True when every cost the later rule can match is already matched by the earlier one (cost_min <= cost < cost_max). */
function covers(earlier: RuleScope, later: RuleScope): boolean {
  return (
    sameScope(earlier.brand_id, later.brand_id) &&
    sameScope(earlier.revenue_group_id, later.revenue_group_id) &&
    minCovers(toNumber(earlier.cost_min), toNumber(later.cost_min)) &&
    maxCovers(toNumber(earlier.cost_max), toNumber(later.cost_max))
  )
}

/** A range with min >= max (upper bound exclusive) matches nothing. */
export function isEmptyCostRange(min: number | null, max: number | null): boolean {
  return min != null && max != null && min >= max
}

/** Only a new or changed priority has to be unique; legacy duplicates stay editable. */
export function isPriorityTaken(
  rules: readonly Pick<MarginRule, 'id' | 'priority'>[],
  priority: number,
  editing: Pick<MarginRule, 'id' | 'priority'> | null,
): boolean {
  if (editing && editing.priority === priority) return false
  return rules.some((r) => r.priority === priority && r.id !== editing?.id)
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

/** Default priority of a new rule: the next free step of 10 behind the highest one. */
export function nextFreePriority(rules: readonly Pick<MarginRule, 'priority'>[]): number {
  return rules.length > 0 ? Math.max(...rules.map((r) => r.priority)) + 10 : 0
}
