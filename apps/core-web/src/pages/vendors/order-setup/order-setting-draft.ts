import type { OrderSetting, SaveOrderSetting } from '@/api/order-files'
import type { OrderTypeDraft } from './OrderTypeRows'

export type SettingDraft = {
  brandId: string
  method: SaveOrderSetting['method']
  formatId: string
  portalUrl: string
  customerNumber: string
  orderTypes: OrderTypeDraft[]
}

export function settingDraft(setting: OrderSetting | null): SettingDraft {
  return {
    brandId: setting?.brandId ? String(setting.brandId) : '',
    method: setting?.method ?? 'FILE',
    formatId: setting?.formatId ?? '',
    portalUrl: setting?.portalUrl ?? '',
    customerNumber: setting?.customerNumber ?? '',
    orderTypes: setting?.orderTypes ?? [],
  }
}

export function settingProblem(draft: SettingDraft): 'format' | 'portal' | 'types' | null {
  if (draft.method === 'FILE' && !draft.formatId) return 'format'
  if (draft.portalUrl && !/^https:\/\/[^\s]+\.[^\s]+/i.test(draft.portalUrl.trim())) return 'portal'
  if (draft.orderTypes.some((type) => !type.name.trim() || !type.code.trim())) return 'types'
  return null
}

export function settingBody(draft: SettingDraft): SaveOrderSetting {
  return {
    brandId: draft.brandId ? Number(draft.brandId) : null,
    method: draft.method,
    formatId: draft.method === 'FILE' ? draft.formatId : null,
    portalUrl: draft.portalUrl.trim() || null,
    customerNumber: draft.customerNumber.trim() || null,
    orderTypes: draft.orderTypes,
  }
}
