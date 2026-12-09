export type PaymentTermsDraft = { netDays: string; skontoDays: string; skontoPercent: string }

export type PaymentTermsPayload = {
  paymentTermDays: number | null
  skontoDays: number | null
  skontoPercent: number | null
}

function toNumberOrNull(value: string): number | null {
  const trimmed = value.trim().replace(',', '.')
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : Number.NaN
}

/** Parses the form draft; null when a value is not a number or Skonto days and percent do not fit together. */
export function parsePaymentTerms(draft: PaymentTermsDraft): PaymentTermsPayload | null {
  const paymentTermDays = toNumberOrNull(draft.netDays)
  const skontoDays = toNumberOrNull(draft.skontoDays)
  const skontoPercent = toNumberOrNull(draft.skontoPercent)
  const values = [paymentTermDays, skontoDays, skontoPercent]
  if (values.some((value) => value !== null && Number.isNaN(value))) return null
  if (values.some((value) => value !== null && (value as number) < 0)) return null
  if ((paymentTermDays !== null && !Number.isInteger(paymentTermDays)) || (skontoDays !== null && !Number.isInteger(skontoDays))) {
    return null
  }
  if ((skontoDays === null) !== (skontoPercent === null)) return null
  if (skontoDays !== null && paymentTermDays !== null && skontoDays >= paymentTermDays) return null
  if (skontoPercent !== null && skontoPercent > 100) return null
  return { paymentTermDays, skontoDays, skontoPercent }
}
