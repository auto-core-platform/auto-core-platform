export type KpiTargetMetric = 'utilisation' | 'productivity'
export type KpiTargetState = 'met' | 'near' | 'below'

export type KpiTargetStatus = { state: KpiTargetState; diff: number }

/** Share of the target from which a value counts as "near" (yellow). */
const NEAR_TARGET_SHARE = 0.9

/**
 * Traffic light of one value against its site target: met (green) at or above the target, near (yellow) from 90 %
 * of the target, below (red) under that. Null without a value or without a maintained target.
 */
export function kpiTargetStatus(value: string | number | null | undefined, target: string | number | null | undefined): KpiTargetStatus | null {
  if (value == null || target == null) return null
  const actual = Number(value)
  const goal = Number(target)
  if (!Number.isFinite(actual) || !Number.isFinite(goal) || goal <= 0) return null
  const state: KpiTargetState = actual >= goal ? 'met' : actual >= goal * NEAR_TARGET_SHARE ? 'near' : 'below'
  return { state, diff: actual - goal }
}
