import type { Vendor } from '@/api/types'

/** AUT-3723: ordering and delivery data of a supplier, as edited on its page. */

export type VendorExtraAddress = NonNullable<Vendor['extra_addresses']>[number]
export type VendorAddressKind = VendorExtraAddress['kind']

export const ADDRESS_PARTS = ['label', 'street', 'zip', 'city', 'country'] as const
export type AddressPart = (typeof ADDRESS_PARTS)[number]
export type AddressDraftRow = { kind: VendorAddressKind } & Record<AddressPart, string>

/** Limits of the API. */
export const MAX_LEAD_DAYS = 30
export const MAX_EXTRA_ADDRESSES = 10

export type VendorOrderingDraft = {
  leadDays: string
  cutoff: string
  portalUrl: string
  /** The address rows as JSON, so that the draft stays a record of strings. */
  addresses: string
}

export type VendorOrderingPayload = {
  deliveryLeadDays: number | null
  orderCutoffTime: string
  orderPortalUrl: string
  extraAddresses: VendorExtraAddress[]
}

export type VendorOrderingField = 'leadDays' | 'cutoff' | 'portalUrl'

export const FIELD_BY_PAYLOAD_KEY: Record<keyof VendorOrderingPayload, keyof VendorOrderingDraft> = {
  deliveryLeadDays: 'leadDays',
  orderCutoffTime: 'cutoff',
  orderPortalUrl: 'portalUrl',
  extraAddresses: 'addresses',
}

export function emptyAddress(kind: VendorAddressKind): AddressDraftRow {
  return { kind, label: '', street: '', zip: '', city: '', country: '' }
}

export function parseAddressRows(json: string): AddressDraftRow[] {
  return JSON.parse(json) as AddressDraftRow[]
}

function toRow(address: VendorExtraAddress): AddressDraftRow {
  const row = emptyAddress(address.kind)
  for (const part of ADDRESS_PARTS) row[part] = address[part] ?? ''
  return row
}

export function toOrderingDraft(vendor: Vendor): VendorOrderingDraft {
  return {
    leadDays: vendor.delivery_lead_days?.toString() ?? '',
    cutoff: vendor.order_cutoff_time ?? '',
    portalUrl: vendor.order_portal_url ?? '',
    addresses: JSON.stringify((vendor.extra_addresses ?? []).map(toRow)),
  }
}

/** Trimmed; blank parts are null like the stored form, and rows without any text are dropped. */
function toAddresses(json: string): VendorExtraAddress[] {
  return parseAddressRows(json).flatMap((row) => {
    const [label, street, zip, city, country] = ADDRESS_PARTS.map((part) => row[part].trim() || null)
    if (!(label || street || zip || city || country)) return []
    return [{ kind: row.kind, label, street, zip, city, country: country?.toUpperCase() ?? null }]
  })
}

export function toOrderingPayload(draft: VendorOrderingDraft): VendorOrderingPayload {
  const leadDays = draft.leadDays.trim()
  return {
    deliveryLeadDays: leadDays === '' ? null : Number(leadDays),
    orderCutoffTime: draft.cutoff,
    orderPortalUrl: draft.portalUrl.trim(),
    extraAddresses: toAddresses(draft.addresses),
  }
}

/** True for an empty value or a web link; only such a value is stored and rendered as a link. */
export function isPortalUrl(value: string): boolean {
  return value === '' || /^https?:\/\/\S+$/i.test(value)
}

/** The first field the API would refuse, if any. */
export function invalidOrderingField(draft: VendorOrderingDraft): VendorOrderingField | null {
  const leadDays = draft.leadDays.trim()
  if (leadDays !== '' && !(/^\d+$/.test(leadDays) && Number(leadDays) <= MAX_LEAD_DAYS)) return 'leadDays'
  return isPortalUrl(draft.portalUrl.trim()) ? null : 'portalUrl'
}

export function addressText(address: VendorExtraAddress): string {
  const town = [address.zip, address.city].filter(Boolean).join(' ')
  return [address.label, address.street, town, address.country].filter(Boolean).join(', ')
}
