import type { OrderSetting, SaveOrderSetting } from '@/api/order-files'
import type { OrderTypeDraft } from './OrderTypeRows'

export type SettingDraft = {
  brandId: string
  method: SaveOrderSetting['method']
  formatId: string
  portalUrl: string
  customerNumber: string
  orderTypes: OrderTypeDraft[]
  brandPrefix: string
  shortNumberFrom: string
  shortNumberTo: string
}

const text = (value: number | null | undefined) => (value ? String(value) : '')

export function settingDraft(setting: OrderSetting | null): SettingDraft {
  return {
    brandId: setting?.brandId ? String(setting.brandId) : '',
    method: setting?.method ?? 'FILE',
    formatId: setting?.formatId ?? '',
    portalUrl: setting?.portalUrl ?? '',
    customerNumber: setting?.customerNumber ?? '',
    orderTypes: setting?.orderTypes ?? [],
    brandPrefix: setting?.brandPrefix ?? '',
    shortNumberFrom: text(setting?.shortNumberFrom),
    shortNumberTo: text(setting?.shortNumberTo),
  }
}

/** Both empty, or two whole numbers with the end not below the start. */
function validRange({ shortNumberFrom: from, shortNumberTo: to }: SettingDraft): boolean {
  if (!from && !to) return true
  return /^[1-9]\d{0,8}$/.test(from) && /^[1-9]\d{0,8}$/.test(to) && Number(from) <= Number(to)
}

export function settingProblem(draft: SettingDraft): 'format' | 'portal' | 'types' | 'range' | null {
  if (draft.method === 'FILE' && !draft.formatId) return 'format'
  if (draft.portalUrl && !/^https:\/\/[^\s]+\.[^\s]+/i.test(draft.portalUrl.trim())) return 'portal'
  if (draft.orderTypes.some((type) => !type.name.trim() || !type.code.trim())) return 'types'
  return validRange(draft) ? null : 'range'
}

export function settingBody(draft: SettingDraft): SaveOrderSetting {
  return {
    brandId: draft.brandId ? Number(draft.brandId) : null,
    method: draft.method,
    formatId: draft.method === 'FILE' ? draft.formatId : null,
    portalUrl: draft.portalUrl.trim() || null,
    customerNumber: draft.customerNumber.trim() || null,
    orderTypes: draft.orderTypes,
    brandPrefix: draft.brandPrefix.trim() || null,
    shortNumberFrom: draft.shortNumberFrom ? Number(draft.shortNumberFrom) : null,
    shortNumberTo: draft.shortNumberTo ? Number(draft.shortNumberTo) : null,
  }
}
