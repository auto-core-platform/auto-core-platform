import type { ResolvedLaborOperation } from '@/api/labor'
import { formatLineNumberText } from './line-number-input'

/** Quantity field text of a labor time; empty while there is no sure time. */
export function laborQtyText(hours: number | null): string {
  return hours === null ? '' : formatLineNumberText(hours)
}

/** The order's vehicle and customer, which decide the fitment time and price-group rate. */
export interface LaborResolveContext {
  vehicleId?: string | null
  customerId?: string | null
  /** Invoice recipient, whose parts price group decides before the customer's. */
  billToCustomerId?: string | null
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

export type LaborTimeCandidate = NonNullable<ResolvedLaborOperation['candidates']>[number]
export type LaborStandardTimeSource = 'VEHICLE' | 'GENERAL' | 'CHOSEN'

/** Time fields of a staged labor draft; with `timeCandidates` and no `standardAw` the user still has to choose. */
export interface StagedLaborTime {
  standardAw?: number | null
  standardTimeSource?: LaborStandardTimeSource
  standardTimeFitmentId?: string
  timeCandidates?: LaborTimeCandidate[]
  timeReason?: ResolvedLaborOperation['ambiguityReason']
}

type LaborTimeResult = Pick<
  ResolvedLaborOperation,
  'standardHours' | 'timeSource' | 'ambiguityReason' | 'candidates'
>

/** The draft's time fields for a search or resolve result; never a guessed time. */
export function stagedLaborTime(result: LaborTimeResult): StagedLaborTime {
  const ambiguous = result.timeSource === 'AMBIGUOUS'
  const source = result.timeSource === 'FITMENT' ? 'VEHICLE' : 'GENERAL'
  return {
    standardAw: ambiguous ? null : result.standardHours,
    standardTimeSource: ambiguous ? undefined : source,
    standardTimeFitmentId: undefined,
    timeCandidates: ambiguous ? result.candidates : undefined,
    timeReason: ambiguous ? result.ambiguityReason : undefined,
  }
}

/** The draft's time fields after the user picked one of the candidates. */
export function chosenLaborTime(candidate: LaborTimeCandidate): StagedLaborTime {
  return {
    standardAw: candidate.standardHours,
    standardTimeSource: 'CHOSEN',
    standardTimeFitmentId: candidate.fitmentId ?? undefined,
  }
}

export function needsLaborTimeChoice(draft: StagedLaborTime | null): boolean {
  return !!draft?.timeCandidates && draft.standardAw == null
}

type LaborPriceResult = { hourlyRate: number; fixedPriceNet?: number | null }

/** AUT-4352: a fixed price wins over the hourly rate; 0 is free of charge. */
export function stagedLaborPrice({ hourlyRate, fixedPriceNet }: LaborPriceResult) {
  const isFixedPrice = fixedPriceNet != null
  return { unitPrice: isFixedPrice ? fixedPriceNet : hourlyRate, isFixedPrice }
}

/** Quantity of a staged labor line: a fixed price is billed once, else the hours. */
export function stagedLaborQtyText(result: { standardHours: number | null; fixedPriceNet?: number | null }): string {
  return laborQtyText(result.fixedPriceNet != null ? 1 : result.standardHours)
}

export interface ResolvableLaborDraft extends StagedLaborTime {
  unitPrice: number
  isFixedPrice?: boolean
  hint?: LaborResolvedHint | null
}

/** The staged labor draft with the resolved rate and time applied. */
export function applyResolvedLabor<T extends ResolvableLaborDraft>(
  draft: T,
  resolved: ResolvedLaborOperation,
): T {
  return {
    ...draft,
    ...stagedLaborPrice(resolved),
    ...stagedLaborTime(resolved),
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
  isFixedPrice?: boolean
}): number | null {
  if (item.standardAw == null) return null
  // A fixed-price line stores the hours of one unit.
  if (item.isFixedPrice) return item.standardAw * item.qty
  return item.laborOperationId ? item.standardAw : item.qty
}
