import { useTranslation } from 'react-i18next'
import { useVendorOpenOrders } from '@/api/vendors'
import { useVendorPayables } from '@/api/vendor-payables'
import type { VendorDetailResponse } from './vendor-detail-tabs'

export function buildVendorHeaderParts(
  vendor: Pick<VendorDetailResponse, 'account_number' | 'supportedBrands'>,
  counts: { openOrders: number | undefined; openBills: number | undefined },
  t: (key: string, options?: Record<string, unknown>) => string,
): string[] {
  const parts: string[] = []
  const account = vendor.account_number?.trim()
  if (account) parts.push(t('vendors.detail.header.account', { ns: 'finance', number: account }))
  const brands = (vendor.supportedBrands ?? []).map((b) => b.name).filter(Boolean)
  if (brands.length > 0) parts.push(brands.join(', '))
  if (counts.openOrders) parts.push(t('vendors.detail.header.openOrders', { ns: 'finance', count: counts.openOrders }))
  if (counts.openBills) parts.push(t('vendors.detail.header.openBills', { ns: 'finance', count: counts.openBills }))
  return parts
}

/** Header subline of the supplier detail: account number, brands and open orders/bills (AUT-1846). */
export function VendorHeaderSummary({ vendor }: { vendor: VendorDetailResponse }) {
  const { t } = useTranslation(['finance'])
  const { data: orders } = useVendorOpenOrders(vendor.id, 1, null)
  const { data: payables } = useVendorPayables(vendor.id)
  const parts = buildVendorHeaderParts(
    vendor,
    { openOrders: orders?.meta?.totalCount, openBills: payables?.open_count },
    t as unknown as (key: string, options?: Record<string, unknown>) => string,
  )
  if (parts.length === 0) return null
  return <span data-testid='vendor-header-summary'>{parts.join(' · ')}</span>
}
