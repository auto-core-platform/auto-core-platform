import { Prisma } from '@prisma/client';

export const STANDARD_FEE_TRIGGER_KINDS = [
  'LABOR_OPERATION',
  'LABOR_CATEGORY',
  'PART',
  'PART_REVENUE_GROUP',
] as const;

export type StandardFeeTriggerKind =
  (typeof STANDARD_FEE_TRIGGER_KINDS)[number];

export type StandardFeeTrigger = {
  kind: StandardFeeTriggerKind;
  refId: string;
  label: string;
};

export type StandardFeeSiteSetting = {
  siteId: string;
  netPrice: number | null;
  disabled: boolean;
};

/** Item number of a standard fee line; FEE lines must carry one. */
export const STANDARD_FEE_ITEM_NO = 'GEB';

function records(value: Prisma.JsonValue): Prisma.JsonObject[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is Prisma.JsonObject =>
          typeof entry === 'object' && entry !== null && !Array.isArray(entry),
      )
    : [];
}

export function readTriggers(value: Prisma.JsonValue): StandardFeeTrigger[] {
  return records(value) as unknown as StandardFeeTrigger[];
}

export function readSiteSettings(
  value: Prisma.JsonValue,
): StandardFeeSiteSetting[] {
  return records(value) as unknown as StandardFeeSiteSetting[];
}

/** Price and availability of a fee at one site. */
export function feeAtSite(
  fee: {
    net_price: Prisma.Decimal;
    is_active: boolean;
    site_settings: Prisma.JsonValue;
  },
  siteId: string,
): { netPrice: Prisma.Decimal; available: boolean } {
  const own = readSiteSettings(fee.site_settings).find(
    (setting) => setting.siteId === siteId,
  );
  return {
    netPrice:
      own?.netPrice == null ? fee.net_price : new Prisma.Decimal(own.netPrice),
    available: fee.is_active && !own?.disabled,
  };
}
