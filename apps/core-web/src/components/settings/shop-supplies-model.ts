import type { LegalEntityRecord, ShopSuppliesBase, UpdateLegalEntityPayload } from '@/api/site-admin'
import { parseLocalizedAmount } from '@/lib/euro-input'
import { formatQuantityLocalized } from '@/lib/format/display'

export type ShopSuppliesForm = {
  enabled: boolean
  percent: string
  base: ShopSuppliesBase
  capNet: string
  revenueGroup: string
}

export type ShopSuppliesErrors = { percent?: 'required' | 'range'; capNet?: 'range' }

/** Stored decimal string ("1500.00") as input text in the UI language; blank stays blank. */
function toInputText(value: string | null, language: string, minimumFractionDigits: number): string {
  if (value === null || value === '') return ''
  return formatQuantityLocalized(value, language, { minimumFractionDigits, maximumFractionDigits: 2 })
}

export function toShopSuppliesForm(entity: LegalEntityRecord, language: string): ShopSuppliesForm {
  return {
    enabled: entity.shop_supplies_enabled,
    percent: toInputText(entity.shop_supplies_percent, language, 0),
    base: entity.shop_supplies_base,
    capNet: toInputText(entity.shop_supplies_cap_net, language, 2),
    revenueGroup: entity.shop_supplies_revenue_group ?? '',
  }
}

export function validateShopSupplies(form: ShopSuppliesForm, language: string): ShopSuppliesErrors {
  const errors: ShopSuppliesErrors = {}
  if (form.percent.trim() === '') {
    if (form.enabled) errors.percent = 'required'
  } else {
    const percent = parseLocalizedAmount(form.percent, language)
    if (percent === null || percent > 100) errors.percent = 'range'
  }
  if (form.capNet.trim() !== '' && parseLocalizedAmount(form.capNet, language) === null) errors.capNet = 'range'
  return errors
}

/** Payload for the legal entity update; blank percent and cap clear the stored value. */
export function buildShopSuppliesPayload(
  id: string,
  form: ShopSuppliesForm,
  language: string,
  storedRevenueGroup: string | null = null,
): UpdateLegalEntityPayload {
  const revenueGroup = form.revenueGroup.trim()
  return {
    id,
    shopSuppliesEnabled: form.enabled,
    shopSuppliesPercent: parseLocalizedAmount(form.percent, language),
    shopSuppliesBase: form.base,
    shopSuppliesCapNet: parseLocalizedAmount(form.capNet, language),
    // AUT-3400: an untouched value is left out, so a stored invalid group does not block the other settings.
    ...(revenueGroup === (storedRevenueGroup ?? '') ? {} : { shopSuppliesRevenueGroup: revenueGroup || null }),
  }
}
