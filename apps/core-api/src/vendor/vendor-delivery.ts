import type { Prisma } from '@prisma/client';

/** AUT-3723: ordering and delivery data of a supplier. */

export const VENDOR_ADDRESS_KINDS = ['RETURN', 'PICKUP'] as const;
export type VendorAddressKind = (typeof VENDOR_ADDRESS_KINDS)[number];

/** More working days than this would not fit the calendar scan of the delivery suggestion. */
export const VENDOR_MAX_LEAD_DAYS = 30;
export const VENDOR_MAX_EXTRA_ADDRESSES = 10;
/** `HH:MM`, or empty to clear. */
export const ORDER_CUTOFF_PATTERN = /^$|^([01]\d|2[0-3]):[0-5]\d$/;
/** Only web links: the value is rendered as a link. Empty clears. */
export const PORTAL_URL_PATTERN = /^$|^https?:\/\/\S+$/i;

export interface VendorExtraAddressInput {
  kind: VendorAddressKind;
  label?: string | null;
  street?: string | null;
  zip?: string | null;
  city?: string | null;
  country?: string | null;
}

export type VendorDeliveryInput = {
  deliveryLeadDays?: number | null;
  orderCutoffTime?: string | null;
  orderPortalUrl?: string | null;
  extraAddresses?: VendorExtraAddressInput[];
};

const text = (value: unknown): string | null =>
  (typeof value === 'string' && value.trim()) || null;

/** Stored form of one address. */
function toStoredAddress(address: VendorExtraAddressInput) {
  return {
    kind: address.kind,
    label: text(address.label),
    street: text(address.street),
    zip: text(address.zip),
    city: text(address.city),
    country: text(address.country)?.toUpperCase() ?? null,
  };
}

const hasContent = (address: ReturnType<typeof toStoredAddress>): boolean =>
  Object.entries(address).some(([key, value]) => key !== 'kind' && value);

/** Entries without any text are dropped. */
function normalizeExtraAddresses(
  addresses: VendorExtraAddressInput[],
): Prisma.InputJsonValue {
  return addresses.map(toStoredAddress).filter(hasContent);
}

/** Columns of the fields that were sent; blank clears. */
export function toDeliveryColumns(data: VendorDeliveryInput) {
  return {
    delivery_lead_days: data.deliveryLeadDays,
    order_cutoff_time:
      data.orderCutoffTime === undefined
        ? undefined
        : text(data.orderCutoffTime),
    order_portal_url:
      data.orderPortalUrl === undefined ? undefined : text(data.orderPortalUrl),
    extra_addresses:
      data.extraAddresses === undefined
        ? undefined
        : normalizeExtraAddresses(data.extraAddresses),
  };
}

/** One line per return address of a stored `extra_addresses` value. */
export function returnAddressLines(stored: unknown): string[] {
  const rows = Array.isArray(stored)
    ? (stored as VendorExtraAddressInput[])
    : [];
  return rows
    .filter((row) => row.kind === 'RETURN')
    .map((row) =>
      [
        row.label,
        row.street,
        [row.zip, row.city].filter(Boolean).join(' '),
        row.country,
      ]
        .filter(Boolean)
        .join(', '),
    )
    .filter(Boolean);
}
