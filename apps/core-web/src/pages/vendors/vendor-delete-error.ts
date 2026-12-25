import type { TFunction } from 'i18next'

import { getErrorMessage, normalizeApiError } from '@/api/api-error'

const LINK_KEYS = [
  ['purchaseOrders', 'vendors.list.linkPurchaseOrders'],
  ['purchaseInvoices', 'vendors.list.linkPurchaseInvoices'],
  ['vehiclePurchases', 'vendors.list.linkVehiclePurchases'],
  ['vehicleOrders', 'vendors.list.linkVehicleOrders'],
  ['vendorArticles', 'vendors.list.linkVendorArticles'],
  ['vendorCreditNotes', 'vendors.list.linkVendorCreditNotes'],
] as const

/** Toast text for a failed vendor delete: only the non-zero link types plus the next step. */
export function vendorDeleteErrorMessage(error: unknown, t: TFunction<'finance'>): string {
  const normalized = normalizeApiError(error)
  if (normalized?.code !== 'VENDOR_HAS_LINKED_RECORDS') {
    return getErrorMessage(error, t('vendors.list.deleteFailed'))
  }
  const links = LINK_KEYS.map(([param, key]) => t(key, { count: Number(normalized.params[param] ?? 0) }))
    .filter((_, index) => Number(normalized.params[LINK_KEYS[index][0]] ?? 0) > 0)
    .join(', ')
  return t('vendors.list.deleteBlockedLinks', { links })
}
