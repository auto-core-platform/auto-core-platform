import type { ResolvedLaborOperation } from '@/api/labor'

/** The order's vehicle and customer, which decide the fitment time and price-group rate. */
export interface LaborResolveContext {
  vehicleId?: string | null
  customerId?: string | null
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
    standardAw: resolved.standardAw,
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
