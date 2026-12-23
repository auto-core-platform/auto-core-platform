import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { INVALID_NUMBER } from '@/lib/number-field'
import {
  hasInvalidPurchaseNumber,
  missingPurchaseFields,
  type PurchaseRequiredField,
  type PurchaseRequiredForm,
} from './purchase-validation'

function missingLabelKey(
  field: PurchaseRequiredField,
  sellerType: PurchaseRequiredForm['seller_type'],
): 'vendor' | 'privateSeller' | Exclude<PurchaseRequiredField, 'seller'> {
  if (field === 'seller') return sellerType === 'VENDOR' ? 'vendor' : 'privateSeller'
  return field
}

/** The labels of the number fields holding unclear text. */
function invalidNumberKeys(form: { purchase_price: string; mileage?: string }) {
  const keys: Array<'mileage' | 'purchasePrice'> = []
  if (form.mileage === INVALID_NUMBER) keys.push('mileage')
  if (form.purchase_price === INVALID_NUMBER) keys.push('purchasePrice')
  return keys
}

/**
 * Names the required fields that still block saving ("Zum Speichern fehlen: …") and says whether the form holds
 * input that is not stored: anything typed while the form cannot be saved, or for any other reason. A refused save is tracked by
 * the autosave itself.
 */
export function usePurchaseRequiredState<F extends PurchaseRequiredForm>(
  form: F,
  emptyForm: F,
  isDraft: boolean,
  /** The form is complete but still cannot be saved (invalid value such as a too-late year, or VIN already in stock). */
  blocked: boolean,
) {
  const { t } = useTranslation('vehicleStock')
  const missing = useMemo(() => (isDraft ? missingPurchaseFields(form) : []), [isDraft, form])
  const fields = missing.map((field) => t(`purchase.${missingLabelKey(field, form.seller_type)}`)).join(', ')
  const toCheck = isDraft && hasInvalidPurchaseNumber(form)
    ? invalidNumberKeys(form).map((key) => t(`purchase.${key}`)).join(', ')
    : ''
  const missingText = missing.length > 0 ? t('purchase.missingHint', { fields }) : ''
  const missingHint = toCheck ? t('purchase.checkHint', { fields: toCheck }) : missingText
  const typed = (Object.keys(emptyForm) as Array<keyof F>).some(
    (key) => key !== 'seller_type' && form[key] !== emptyForm[key],
  )
  return { missingHint, hasUnsaved: isDraft && typed && (missing.length > 0 || blocked) }
}
