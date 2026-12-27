import type { TFunction } from 'i18next'
import { i18n } from '@/lib/i18n'
import { parseSmallAmountLimit, smallAmountLimitText } from './small-amount-limit'
import type { LegalEntityRecord, UpdateLegalEntityPayload } from '@/api/site-admin'
import type { SellerFieldErrors, SellerValidatedField } from '@/lib/legal-entity-seller-validation'

export type SellerFormState = {
  name: string
  addressStreet: string
  addressLine2: string
  addressZip: string
  addressCity: string
  taxNumber: string
  vatId: string
  iban: string
  bic: string
  bankName: string
  email: string
  phone: string
  registrationNumber: string
  registrationCourt: string
  representatives: string
  paymentTermsDays: string
  paymentTermsText: string
  smallAmountLimit: string
  rksvMode: LegalEntityRecord['rksv_mode']
  vatTaxation: NonNullable<LegalEntityRecord['vat_taxation']> | ''
}

export function toFormState(entity: LegalEntityRecord): SellerFormState {
  return {
    name: entity.name,
    addressStreet: entity.address_street ?? '',
    addressLine2: entity.address_line2 ?? '',
    addressZip: entity.address_zip ?? '',
    addressCity: entity.address_city ?? '',
    taxNumber: entity.tax_number ?? '',
    vatId: entity.vat_id ?? '',
    iban: entity.iban ?? '',
    bic: entity.bic ?? '',
    bankName: entity.bank_name ?? '',
    email: entity.email ?? '',
    phone: entity.phone ?? '',
    registrationNumber: entity.registration_number ?? '',
    registrationCourt: entity.registration_court ?? '',
    representatives: entity.representatives ?? '',
    paymentTermsDays:
      entity.payment_terms_days === null ? '' : String(entity.payment_terms_days),
    paymentTermsText: entity.payment_terms_text ?? '',
    smallAmountLimit: smallAmountLimitText(entity.small_amount_invoice_limit, i18n.language),
    rksvMode: entity.rksv_mode ?? 'OFF',
    vatTaxation: entity.vat_taxation ?? '',
  }
}

/** Why the server would refuse ACP with TSE for this answer on taxation; null when it can be saved. */
export function fiscalModeBlocker(
  form: Pick<SellerFormState, 'rksvMode' | 'vatTaxation'>,
): 'required' | 'refused' | null {
  if (form.rksvMode !== 'REQUIRED_ACP_TSE') return null
  if (form.vatTaxation === '') return 'required'
  return form.vatTaxation === 'RECEIVED' ? 'refused' : null
}

/** A refused combination keeps the saved mode in the PATCH, so the other fields still save. */
export function keepSavedFiscalMode(form: SellerFormState, saved: SellerFormState): SellerFormState {
  if (!fiscalModeBlocker(form)) return form
  return { ...form, rksvMode: saved.rksvMode, vatTaxation: saved.vatTaxation }
}

/** The server compacts UID/IBAN/BIC. */
export const SERVER_NORMALIZED_FIELDS = ['vatId', 'iban', 'bic'] as const

function normalizeOptionalFormString(value: string): string | null {
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

function getPaymentTermsDaysError(
  value: string,
  t: TFunction<'settings'>,
): string | null {
  const trimmed = value.trim()
  if (trimmed === '') {
    return t('legalEntities.seller.errors.paymentTermsDaysRequired')
  }
  if (!/^\d+$/.test(trimmed)) {
    return t('legalEntities.seller.errors.paymentTermsDaysRange')
  }
  const parsed = Number.parseInt(trimmed, 10)
  if (parsed < 0 || parsed > 365) {
    return t('legalEntities.seller.errors.paymentTermsDaysRange')
  }
  return null
}

/** A queued save must not send an emptied name or unusable payment terms; the other fields still save. */
export function keepSavedRequiredFields(
  form: SellerFormState,
  saved: SellerFormState,
  t: TFunction<'settings'>,
  country: LegalEntityRecord['country_iso'],
): SellerFormState {
  return {
    ...form,
    name: form.name.trim() ? form.name : saved.name,
    paymentTermsDays:
      getPaymentTermsDaysError(form.paymentTermsDays, t) === null ? form.paymentTermsDays : saved.paymentTermsDays,
    smallAmountLimit:
      parseSmallAmountLimit(form.smallAmountLimit, country, i18n.language) === undefined
        ? saved.smallAmountLimit
        : form.smallAmountLimit,
  }
}

type SellerRequiredField = 'name' | 'paymentTermsDays'

export function getSellerRequiredErrors(
  form: SellerFormState,
  t: TFunction<'settings'>,
): Partial<Record<SellerRequiredField, string>> {
  const errors: Partial<Record<SellerRequiredField, string>> = {}
  if (form.name.trim() === '') errors.name = t('legalEntities.seller.errors.nameRequired')
  const paymentTermsDays = getPaymentTermsDaysError(form.paymentTermsDays, t)
  if (paymentTermsDays) errors.paymentTermsDays = paymentTermsDays
  return errors
}

export function buildSellerUpdatePayload(
  entityId: string,
  form: SellerFormState,
  country: LegalEntityRecord['country_iso'],
): UpdateLegalEntityPayload {
  const paymentTermsDays = Number.parseInt(form.paymentTermsDays.trim(), 10)

  return {
    id: entityId,
    name: form.name.trim(),
    addressStreet: normalizeOptionalFormString(form.addressStreet),
    addressLine2: normalizeOptionalFormString(form.addressLine2),
    addressZip: normalizeOptionalFormString(form.addressZip),
    addressCity: normalizeOptionalFormString(form.addressCity),
    taxNumber: normalizeOptionalFormString(form.taxNumber),
    vatId: normalizeOptionalFormString(form.vatId),
    iban: normalizeOptionalFormString(form.iban),
    bic: normalizeOptionalFormString(form.bic),
    bankName: normalizeOptionalFormString(form.bankName),
    email: normalizeOptionalFormString(form.email),
    phone: normalizeOptionalFormString(form.phone),
    registrationNumber: normalizeOptionalFormString(form.registrationNumber),
    registrationCourt: normalizeOptionalFormString(form.registrationCourt),
    representatives: normalizeOptionalFormString(form.representatives),
    paymentTermsDays,
    paymentTermsText: normalizeOptionalFormString(form.paymentTermsText),
    smallAmountInvoiceLimit: parseSmallAmountLimit(form.smallAmountLimit, country, i18n.language),
    rksvMode: form.rksvMode,
    vatTaxation: form.vatTaxation || null,
  }
}

export function sellerFieldA11y(field: SellerValidatedField, errors: SellerFieldErrors) {
  return {
    'aria-invalid': Boolean(errors[field]),
    'aria-describedby': errors[field] ? `seller-${field}-error` : undefined,
    className: 'max-sm:min-h-11',
  }
}
