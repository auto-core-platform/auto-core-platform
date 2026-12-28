import { DEFAULT_PAYMENT_TERM_DAYS } from '@/features/purchase-bills/payment-terms'

export type PaymentTermsDraft = { netDays: string; skontoDays: string; skontoPercent: string }

export type PaymentTermsPayload = {
  paymentTermDays: number | null
  skontoDays: number | null
  skontoPercent: number | null
}

export type PaymentTermsField = keyof PaymentTermsDraft
export type PaymentTermsError = 'number' | 'percent' | 'skontoPair' | 'skontoWindow'
export type PaymentTermsResult =
  | { ok: true; value: PaymentTermsPayload }
  | { ok: false; field: PaymentTermsField; error: PaymentTermsError }

const fail = (field: PaymentTermsField, error: PaymentTermsError): PaymentTermsResult => ({ ok: false, field, error })

/** Empty = null, a non-number = NaN. */
function toNumberOrNull(value: string): number | null {
  const trimmed = value.trim().replace(',', '.')
  if (!trimmed) return null
  return Number(trimmed)
}

/** Compares what the entries mean: "2.5" and "2,5" are the same terms. */
export function paymentTermsChanged(draft: PaymentTermsDraft, stored: PaymentTermsDraft): boolean {
  const values = (terms: PaymentTermsDraft) => [terms.netDays, terms.skontoDays, terms.skontoPercent].map((value) => String(toNumberOrNull(value))).join()
  return values(draft) !== values(stored)
}

/** Same limits as the API (`create-vendor.dto.ts`). */
const MAX_DAYS = 365

const isWholeDays = (value: number | null) => value === null || (Number.isInteger(value) && value >= 0 && value <= MAX_DAYS)

/** 0 to 100 with at most two decimals. */
const isPercent = (value: number | null) => value === null || (value >= 0 && value <= 100 && Math.round(value * 100) / 100 === value)

/** Parses the form draft; names the field and the reason when the draft cannot be saved. */
export function parsePaymentTerms(draft: PaymentTermsDraft): PaymentTermsResult {
  const paymentTermDays = toNumberOrNull(draft.netDays)
  const skontoDays = toNumberOrNull(draft.skontoDays)
  const skontoPercent = toNumberOrNull(draft.skontoPercent)
  if (!isWholeDays(paymentTermDays)) return fail('netDays', 'number')
  if (!isWholeDays(skontoDays)) return fail('skontoDays', 'number')
  if (!isPercent(skontoPercent)) return fail('skontoPercent', 'percent')
  if ((skontoDays === null) !== (skontoPercent === null)) {
    return fail(skontoDays === null ? 'skontoDays' : 'skontoPercent', 'skontoPair')
  }
  if (skontoDays !== null && skontoDays >= (paymentTermDays ?? DEFAULT_PAYMENT_TERM_DAYS)) {
    return fail('skontoDays', 'skontoWindow')
  }
  return { ok: true, value: { paymentTermDays, skontoDays, skontoPercent } }
}
