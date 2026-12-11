import type { CreateLaborPriceGroupPayload, LaborPriceGroup } from '@/api/labor'

export type PriceGroupFormState = {
  code: string
  name: string
  rate: string
  /** ISO date the changed rate starts on; only sent when the rate of an existing group changes. */
  validFrom: string
  isActive: boolean
}

/** Today as local ISO `yyyy-MM-dd`. */
export function todayIso(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export const EMPTY_PRICE_GROUP_FORM: PriceGroupFormState = {
  code: '',
  name: '',
  rate: '',
  validFrom: '',
  isActive: true,
}

export function priceGroupToForm(group: LaborPriceGroup): PriceGroupFormState {
  return {
    code: group.code,
    name: group.name,
    rate: String(group.hourly_rate).replace('.', ','),
    validFrom: todayIso(),
    isActive: group.is_active,
  }
}

/** The new rate when an existing group's rate was edited, else null. */
export function changedRate(form: PriceGroupFormState, group: LaborPriceGroup | null): number | null {
  const rate = parsePriceGroupRate(form.rate)
  return group && rate !== null && rate !== group.hourly_rate ? rate : null
}

/** Parses "95,50" or "95.5" into a rate with at most two decimals; null when it is not a number >= 0. */
export function parsePriceGroupRate(input: string): number | null {
  const normalized = input.trim().replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null
  return Number(normalized)
}

export type PriceGroupFormResult =
  | {
      ok: true
      payload: CreateLaborPriceGroupPayload & { valid_from?: string }
    }
  | { ok: false; field: 'code' | 'name' | 'rate' }

export function buildPriceGroupPayload(form: PriceGroupFormState, group: LaborPriceGroup | null = null): PriceGroupFormResult {
  const code = form.code.trim()
  const name = form.name.trim()
  const rate = parsePriceGroupRate(form.rate)
  if (!code) return { ok: false, field: 'code' }
  if (!name) return { ok: false, field: 'name' }
  if (rate === null) return { ok: false, field: 'rate' }
  const validFrom = changedRate(form, group) !== null && form.validFrom ? { valid_from: form.validFrom } : {}
  return {
    ok: true,
    payload: {
      code,
      name,
      hourly_rate: rate,
      is_active: form.isActive,
      ...validFrom,
    },
  }
}
