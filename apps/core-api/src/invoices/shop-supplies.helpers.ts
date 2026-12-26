import {
  CostBearer,
  DiscountType,
  Prisma,
  ShopSuppliesBase,
} from '@prisma/client';
import { discountedLineNet } from './line-net.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export type ShopSuppliesSettings = {
  percent: Prisma.Decimal;
  base: ShopSuppliesBase;
  cap_net: Prisma.Decimal | null;
  revenue_group: string | null;
};

type BaseLine = {
  type?: string | null;
  quantity: Prisma.Decimal | number | string;
  unit_price?: Prisma.Decimal | number | string;
  unitPrice?: Prisma.Decimal | number | string;
  tax_rate?: Prisma.Decimal | number | string | null;
  taxRate?: Prisma.Decimal | number | string;
  tax_reason?: string | null;
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | number | string | null;
  cost_bearer?: CostBearer | null;
  is_shop_supplies?: boolean;
};

/** Bearers that never pay the surcharge: the manufacturer or the dealer carries those costs. */
const EXCLUDED_BEARERS: ReadonlySet<CostBearer> = new Set([
  CostBearer.WARRANTY,
  CostBearer.INTERNAL,
]);

export const SHOP_SUPPLIES_DESCRIPTION = 'Kleinmaterial';

function rateOf(line: BaseLine): number {
  return Number(line.tax_rate ?? line.taxRate ?? Number.MAX_SAFE_INTEGER);
}

function inBase(line: BaseLine, base: ShopSuppliesBase): boolean {
  if (line.type === 'LABOR') {
    return base !== ShopSuppliesBase.PARTS;
  }
  if (line.type === 'PART') {
    return base !== ShopSuppliesBase.LABOR;
  }
  return false;
}

/** Surcharge net amount for the lines (0 when nothing is chargeable); capped, 2 decimals. */
export function computeShopSuppliesNet(
  lines: BaseLine[],
  settings: ShopSuppliesSettings,
): Prisma.Decimal {
  const baseNet = lines
    .filter(
      (line) =>
        !line.is_shop_supplies &&
        !(line.cost_bearer && EXCLUDED_BEARERS.has(line.cost_bearer)) &&
        inBase(line, settings.base),
    )
    .reduce(
      (sum, line) => sum.add(discountedLineNet(line)),
      new Prisma.Decimal(0),
    );
  const raw = baseNet
    .mul(settings.percent)
    .div(100)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  if (settings.cap_net !== null && raw.gt(settings.cap_net)) {
    return settings.cap_net;
  }
  return raw;
}

/**
 * Returns the lines plus one shop supplies line. Idempotent: lines that already contain a
 * surcharge line are returned unchanged, so drafting again never adds a second one.
 */
export function withShopSupplies<T extends BaseLine & { description?: string }>(
  lines: T[],
  settings: ShopSuppliesSettings | null,
): Array<
  T | (BaseLine & { description: string; revenue_group_name: string | null })
> {
  if (!settings || lines.some((line) => line.is_shop_supplies)) {
    return lines;
  }
  const net = computeShopSuppliesNet(lines, settings);
  if (net.lte(0)) {
    return lines;
  }
  // AUT-4368: lines may differ in rate; the surcharge takes the highest of its base, never less VAT.
  const chargeable = lines
    .filter((line) => inBase(line, settings.base))
    .sort(
      (a, b) =>
        rateOf(b) - rateOf(a) ||
        Number(Boolean(b.tax_reason)) - Number(Boolean(a.tax_reason)),
    )[0];
  return [
    ...lines,
    {
      type: 'FEE',
      description: SHOP_SUPPLIES_DESCRIPTION,
      quantity: new Prisma.Decimal(1),
      unit_price: net,
      tax_rate: chargeable?.tax_rate ?? chargeable?.taxRate,
      tax_reason: chargeable?.tax_reason,
      revenue_group_name: settings.revenue_group,
      is_shop_supplies: true,
    },
  ];
}

/** Settings of the legal entity that owns the site; null when the surcharge is off or unset. */
export async function loadShopSuppliesSettings(
  db: Pick<PrismaService, 'site'> | Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
): Promise<ShopSuppliesSettings | null> {
  const site = await db.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: {
      legal_entity: {
        select: {
          shop_supplies_enabled: true,
          shop_supplies_percent: true,
          shop_supplies_base: true,
          shop_supplies_cap_net: true,
          shop_supplies_revenue_group: true,
        },
      },
    },
  });
  const entity = site?.legal_entity;
  if (!entity?.shop_supplies_enabled || !entity.shop_supplies_percent) {
    return null;
  }
  if (entity.shop_supplies_percent.lte(0)) {
    return null;
  }
  return {
    percent: entity.shop_supplies_percent,
    base: entity.shop_supplies_base,
    cap_net: entity.shop_supplies_cap_net,
    revenue_group: entity.shop_supplies_revenue_group,
  };
}
