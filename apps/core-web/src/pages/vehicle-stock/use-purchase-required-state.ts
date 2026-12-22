import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { missingPurchaseFields, type PurchaseRequiredField, type PurchaseRequiredForm } from './purchase-validation'

function missingLabelKey(
  field: PurchaseRequiredField,
  sellerType: PurchaseRequiredForm['seller_type'],
): 'vendor' | 'privateSeller' | Exclude<PurchaseRequiredField, 'seller'> {
  if (field === 'seller') return sellerType === 'VENDOR' ? 'vendor' : 'privateSeller'
  return field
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
  const missingHint = missing.length > 0 ? t('purchase.missingHint', { fields }) : ''
  const typed = (Object.keys(emptyForm) as Array<keyof F>).some(
    (key) => key !== 'seller_type' && form[key] !== emptyForm[key],
  )
  return { missingHint, hasUnsaved: isDraft && typed && (missing.length > 0 || blocked) }
}
