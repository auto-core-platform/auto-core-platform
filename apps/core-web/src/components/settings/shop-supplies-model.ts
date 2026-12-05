import type { LegalEntityRecord, ShopSuppliesBase, UpdateLegalEntityPayload } from '@/api/site-admin'

export type ShopSuppliesForm = {
  enabled: boolean
  percent: string
  base: ShopSuppliesBase
  capNet: string
  revenueGroup: string
}

export type ShopSuppliesErrors = { percent?: 'required' | 'range'; capNet?: 'range' }

export function toShopSuppliesForm(entity: LegalEntityRecord): ShopSuppliesForm {
  return {
    enabled: entity.shop_supplies_enabled,
    percent: entity.shop_supplies_percent ?? '',
    base: entity.shop_supplies_base,
    capNet: entity.shop_supplies_cap_net ?? '',
    revenueGroup: entity.shop_supplies_revenue_group ?? '',
  }
}

function parseAmount(raw: string): number | null {
  const value = Number(raw.trim().replace(',', '.'))
  return raw.trim() === '' || !Number.isFinite(value) ? Number.NaN : value
}

export function validateShopSupplies(form: ShopSuppliesForm): ShopSuppliesErrors {
  const errors: ShopSuppliesErrors = {}
  if (form.percent.trim() === '') {
    if (form.enabled) errors.percent = 'required'
  } else {
    const percent = parseAmount(form.percent)
    if (percent === null || Number.isNaN(percent) || percent < 0 || percent > 100) errors.percent = 'range'
  }
  if (form.capNet.trim() !== '') {
    const cap = parseAmount(form.capNet)
    if (cap === null || Number.isNaN(cap) || cap < 0) errors.capNet = 'range'
  }
  return errors
}

/** Payload for the legal entity update; blank percent and cap clear the stored value. */
export function buildShopSuppliesPayload(id: string, form: ShopSuppliesForm): UpdateLegalEntityPayload {
  const percent = form.percent.trim() === '' ? null : Number(form.percent.trim().replace(',', '.'))
  const cap = form.capNet.trim() === '' ? null : Number(form.capNet.trim().replace(',', '.'))
  return {
    id,
    shopSuppliesEnabled: form.enabled,
    shopSuppliesPercent: percent,
    shopSuppliesBase: form.base,
    shopSuppliesCapNet: cap,
    shopSuppliesRevenueGroup: form.revenueGroup.trim() === '' ? null : form.revenueGroup.trim(),
  }
}
