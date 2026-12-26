import { useTranslation } from 'react-i18next'
import type { VendorDetailResponse } from './vendor-detail-tabs'

export function buildVendorHeaderParts(
  vendor: Pick<VendorDetailResponse, 'account_number' | 'supportedBrands'>,
  t: (key: string, options?: Record<string, unknown>) => string,
): string[] {
  const parts: string[] = []
  const account = vendor.account_number?.trim()
  if (account) parts.push(t('vendors.detail.header.account', { ns: 'finance', number: account }))
  const brands = (vendor.supportedBrands ?? []).map((b) => b.name).filter(Boolean)
  parts.push(brands.length > 0 ? brands.join(', ') : t('vendors.detail.header.noBrands', { ns: 'finance' }))
  return parts
}

/** Header subline of the supplier detail: account number and brands (AUT-1846; open counts removed in AUT-2437, the tabs list them). */
export function VendorHeaderSummary({ vendor }: { vendor: VendorDetailResponse }) {
  const { t } = useTranslation(['finance'])
  const parts = buildVendorHeaderParts(vendor, t as unknown as (key: string, options?: Record<string, unknown>) => string)
  return <span data-testid='vendor-header-summary'>{parts.join(' · ')}</span>
}
