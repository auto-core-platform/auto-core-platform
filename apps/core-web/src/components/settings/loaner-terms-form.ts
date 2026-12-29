import type { LoanerTerms, LoanerTermsPayload } from '@/api/loaner-protocol'
import { centsToEuroInput } from '@/pages/workshop/loaner-return-cost'
import { parseEuroToCents, parseIntegerInput } from '@/lib/euro-input'

export const LOANER_TERMS_AMOUNT_FIELDS = [
  'deductible',
  'fineProcessing',
  'fuelSurcharge',
  'pricePerKm',
] as const
export const LOANER_TERMS_TEXT_FIELDS = ['freeKm', 'accidentPhone', 'returnPlace', 'countries'] as const

export type LoanerTermsForm = Record<
  (typeof LOANER_TERMS_AMOUNT_FIELDS)[number] | (typeof LOANER_TERMS_TEXT_FIELDS)[number] | 'body',
  string
> & { vignette: boolean; casco: boolean }

export function loanerTermsForm(current: LoanerTerms | null): LoanerTermsForm {
  const amount = (cents: number | null | undefined) => (cents == null ? '' : centsToEuroInput(cents))
  return {
    body: current?.body ?? '',
    deductible: amount(current?.deductibleCents),
    fineProcessing: amount(current?.fineProcessingCents),
    fuelSurcharge: amount(current?.fuelSurchargeCents),
    pricePerKm: amount(current?.pricePerKmCents),
    freeKm: current?.freeKm == null ? '' : String(current.freeKm),
    accidentPhone: current?.accidentPhone ?? '',
    returnPlace: current?.returnPlace ?? '',
    countries: current?.countriesAbroad ?? '',
    vignette: current?.vignette ?? false,
    casco: current?.casco ?? false,
  }
}

export type LoanerTermsFormError = 'bodyRequired' | 'amountInvalid'

/** Empty fields stay empty (null); an unreadable number blocks the approval. */
export function loanerTermsPayload(
  form: LoanerTermsForm,
  legalEntityId: string,
  language: LoanerTermsPayload['language'],
): { payload: LoanerTermsPayload } | { error: LoanerTermsFormError } {
  if (!form.body.trim()) return { error: 'bodyRequired' }
  const amounts = LOANER_TERMS_AMOUNT_FIELDS.map((field) => {
    const text = form[field].trim()
    return text ? parseEuroToCents(text) : null
  })
  const freeKm = form.freeKm.trim() ? parseIntegerInput(form.freeKm) : null
  const unreadable = LOANER_TERMS_AMOUNT_FIELDS.some((field, index) => form[field].trim() && amounts[index] == null)
  if (unreadable || (form.freeKm.trim() && freeKm == null)) return { error: 'amountInvalid' }
  const [deductibleCents, fineProcessingCents, fuelSurchargeCents, pricePerKmCents] = amounts
  return {
    payload: {
      legalEntityId,
      language,
      body: form.body.trim(),
      deductibleCents,
      fineProcessingCents,
      fuelSurchargeCents,
      pricePerKmCents,
      freeKm,
      accidentPhone: form.accidentPhone.trim() || null,
      returnPlace: form.returnPlace.trim() || null,
      countriesAbroad: form.countries.trim() || null,
      vignette: form.vignette,
      casco: form.casco,
    },
  }
}
