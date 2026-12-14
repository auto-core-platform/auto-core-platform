import type { ResolvedLaborOperation } from '@/api/labor'

/** The order's vehicle and customer, which decide the fitment time and price-group rate. */
export interface LaborResolveContext {
  vehicleId?: string | null
  customerId?: string | null
  /** Service date (ISO `yyyy-MM-dd`) that selects the price-group rate; empty = today. */
  date?: string | null
}

/** Local calendar day (`yyyy-MM-dd`) of the order's scheduled start, or undefined when not scheduled. */
export function serviceDateOf(scheduledStartAt: string | null | undefined): string | undefined {
  if (!scheduledStartAt) return undefined
  const start = new Date(scheduledStartAt)
  if (Number.isNaN(start.getTime())) return undefined
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`
}

export type LaborResolvedHint = 'fitment' | 'priceGroup' | 'both'

/** Which resolved source (if any) differs from the operation's own values. */
export function laborResolvedHint(resolved: ResolvedLaborOperation): LaborResolvedHint | null {
  const fitment = resolved.timeSource === 'FITMENT'
  const priceGroup = resolved.rateSource === 'PRICE_GROUP'
  if (fitment && priceGroup) return 'both'
  if (fitment) return 'fitment'
  return priceGroup ? 'priceGroup' : null
}

export interface ResolvableLaborDraft {
  unitPrice: number
  standardAw?: number | null
  hint?: LaborResolvedHint | null
}

/** The staged labor draft with the resolved rate and time applied. */
export function applyResolvedLabor<T extends ResolvableLaborDraft>(
  draft: T,
  resolved: ResolvedLaborOperation,
): T {
  return {
    ...draft,
    unitPrice: resolved.hourlyRate,
    standardAw: resolved.standardHours,
    hint: laborResolvedHint(resolved),
  }
}

interface StagedLaborLoadState {
  type: string
  laborOperationId?: string
  isResolving?: boolean
}

/** True while a staged labor draft still waits for its metadata or resolved values. */
export function isStagedLaborLoading(
  draft: StagedLaborLoadState | null,
  isFetchingOperation: boolean,
): boolean {
  if (!draft) return false
  if (draft.isResolving) return true
  return draft.type === 'LABOR' && !!draft.laborOperationId && isFetchingOperation
}

/**
 * Standard time of a labor line in hours. Internal lines store the hours converted from AW (AUT-1917);
 * older catalog lines (no labor operation) keep the provider's raw AW there and carry the hours in `qty`.
 */
export function laborStandardHours(item: {
  laborOperationId?: string | null
  standardAw?: number | null
  qty: number
}): number | null {
  if (item.standardAw == null) return null
  return item.laborOperationId ? item.standardAw : item.qty
}
