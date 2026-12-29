import type { LoanerChargeInput, LoanerChargeKind } from '@/api/loaner-charges'
import { parseEuroToCents } from '@/lib/euro-input'
import { downscalePhoto } from './loaner-damage'
import { blobToDataUrl } from '@/lib/blob-to-data-url'

/** Fuel has its own calculated row; these are added with one click. */
export const LOANER_ADDABLE_CHARGE_KINDS = [
  'FINE',
  'FINE_HANDLING',
  'TOLL',
  'CLEANING',
  'EXTRA_KM',
  'DAMAGE',
] as const satisfies readonly LoanerChargeKind[]

export const LOANER_CHARGE_MAX_ROWS = 9
const MAX_ATTACHMENT_CHARS = 1_000_000

export type LoanerChargeDraft = {
  key: number
  kind: LoanerChargeKind
  amount: string
  attachment?: { dataUrl: string; name: string }
}

export type LoanerChargeProblem = 'amount' | 'attachment' | 'account'

export function loanerChargeProblem(
  draft: LoanerChargeDraft,
  blockedKinds: readonly string[],
): LoanerChargeProblem | null {
  if (blockedKinds.includes(draft.kind)) return 'account'
  if (!((parseEuroToCents(draft.amount) ?? 0) > 0)) return 'amount'
  return draft.kind === 'FINE' && !draft.attachment ? 'attachment' : null
}

export function toLoanerChargeInputs(drafts: readonly LoanerChargeDraft[]): LoanerChargeInput[] {
  return drafts.map((draft) => ({
    kind: draft.kind,
    amountCents: parseEuroToCents(draft.amount) ?? undefined,
    attachmentDataUrl: draft.attachment?.dataUrl,
    attachmentName: draft.attachment?.name.slice(0, 200),
  }))
}

type FuelBasis = {
  tankLiters: number | null
  fuelPriceCentsPerLiter: number | null
  fuelFlatFeeCents: number | null
  fuelOut?: number | null
}

export type LoanerFuelProposal =
  | { state: 'none' }
  | { state: 'noTank' | 'noPrice' }
  | { state: 'ok'; liters: number; priceCents: number; flatFeeCents: number; amountCents: number }

/** The same calculation as the API: missing share of the tank x price per litre, plus the flat fee. */
export function proposeLoanerFuel(basis: FuelBasis, fuelIn: string): LoanerFuelProposal {
  const missing = fuelIn.trim() === '' || basis.fuelOut == null ? 0 : basis.fuelOut - Number(fuelIn)
  if (!(missing > 0)) return { state: 'none' }
  if (!basis.tankLiters) return { state: 'noTank' }
  if (!basis.fuelPriceCentsPerLiter) return { state: 'noPrice' }
  const liters = (basis.tankLiters * missing) / 100
  const flatFeeCents = basis.fuelFlatFeeCents ?? 0
  return {
    state: 'ok',
    liters,
    priceCents: basis.fuelPriceCentsPerLiter,
    flatFeeCents,
    amountCents: Math.round(liters * basis.fuelPriceCentsPerLiter) + flatFeeCents,
  }
}

/** The notice as a data URL the API accepts; photos are downscaled, a PDF must be small enough. */
export async function readLoanerNotice(file: File): Promise<string> {
  if (file.type.startsWith('image/')) return downscalePhoto(file)
  if (file.type !== 'application/pdf') throw new Error('notice-type')
  const dataUrl = await blobToDataUrl(file)
  if (dataUrl.length > MAX_ATTACHMENT_CHARS) throw new Error('notice-too-large')
  return dataUrl
}
