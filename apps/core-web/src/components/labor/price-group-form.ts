import type { CreateLaborPriceGroupPayload, LaborPriceGroup } from '@/api/labor'

export type PriceGroupFormState = {
  code: string
  name: string
  rate: string
  isActive: boolean
}

export const EMPTY_PRICE_GROUP_FORM: PriceGroupFormState = { code: '', name: '', rate: '', isActive: true }

export function priceGroupToForm(group: LaborPriceGroup): PriceGroupFormState {
  return { code: group.code, name: group.name, rate: String(group.hourly_rate).replace('.', ','), isActive: group.is_active }
}

/** Parses "95,50" or "95.5" into a rate with at most two decimals; null when it is not a number >= 0. */
export function parsePriceGroupRate(input: string): number | null {
  const normalized = input.trim().replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null
  return Number(normalized)
}

export type PriceGroupFormResult =
  | { ok: true; payload: CreateLaborPriceGroupPayload }
  | { ok: false; field: 'code' | 'name' | 'rate' }

export function buildPriceGroupPayload(form: PriceGroupFormState): PriceGroupFormResult {
  const code = form.code.trim()
  const name = form.name.trim()
  const rate = parsePriceGroupRate(form.rate)
  if (!code) return { ok: false, field: 'code' }
  if (!name) return { ok: false, field: 'name' }
  if (rate === null) return { ok: false, field: 'rate' }
  return { ok: true, payload: { code, name, hourly_rate: rate, is_active: form.isActive } }
}
