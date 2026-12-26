import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** AUT-2595: fixed invoice sources that take a configurable default revenue group. */
export const DEFAULT_REVENUE_GROUP_SOURCES = [
  'labor',
  'fee',
  'vehicle_margin',
  // AUT-4545: lines of a standard-VAT vehicle sale.
  'vehicle_standard',
  'accessory',
  'transfer',
  'manual',
] as const;
export type DefaultRevenueGroupSource =
  (typeof DEFAULT_REVENUE_GROUP_SOURCES)[number];

export const DEFAULT_REVENUE_GROUP_SETTING_KEYS = {
  labor: 'default_revenue_group_labor_id',
  fee: 'default_revenue_group_fee_id',
  vehicle_margin: 'default_revenue_group_vehicle_margin_id',
  vehicle_standard: 'default_revenue_group_vehicle_standard_id',
  accessory: 'default_revenue_group_accessory_id',
  transfer: 'default_revenue_group_transfer_id',
  manual: 'default_revenue_group_manual_id',
} as const satisfies Record<DefaultRevenueGroupSource, string>;

export const DEFAULT_REVENUE_GROUP_INVALID_CODE =
  'DEFAULT_REVENUE_GROUP_INVALID';

export type RevenueGroupRef = {
  id: number;
  name: string;
  /** VAT rate of the group; lines without an own rate take it (AUT-4343). */
  taxRate?: Prisma.Decimal;
};
export type DefaultRevenueGroups = Partial<
  Record<DefaultRevenueGroupSource, RevenueGroupRef>
> & {
  /** Every group of the tenant by name: lets a line that only carries a group name get its id. */
  named?: ReadonlyMap<string, RevenueGroupRef>;
};

type Db = Pick<Prisma.TransactionClient, 'financeSettings' | 'revenueGroup'>;

/** Default revenue groups of the tenant; a source without a (still existing) group is absent. */
export async function loadDefaultRevenueGroups(
  db: Db,
  tenantId: string,
): Promise<DefaultRevenueGroups> {
  const settings = await db.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: {
      default_revenue_group_labor_id: true,
      default_revenue_group_fee_id: true,
      default_revenue_group_vehicle_margin_id: true,
      default_revenue_group_vehicle_standard_id: true,
      default_revenue_group_accessory_id: true,
      default_revenue_group_transfer_id: true,
      default_revenue_group_manual_id: true,
    },
  });
  const groups = await db.revenueGroup.findMany({
    where: { tenant_id: tenantId },
    select: { id: true, name: true, is_active: true, tax_rate: true },
  });
  const byId = new Map(groups.map((group) => [group.id, group]));
  const toRef = (group: (typeof groups)[number]): RevenueGroupRef => ({
    id: group.id,
    name: group.name,
    taxRate: group.tax_rate,
  });
  const result: DefaultRevenueGroups = {
    named: new Map(groups.map((group) => [group.name, toRef(group)])),
  };
  if (!settings) return result;
  for (const source of DEFAULT_REVENUE_GROUP_SOURCES) {
    const id = settings[DEFAULT_REVENUE_GROUP_SETTING_KEYS[source]];
    const group = id === null ? undefined : byId.get(id);
    // A deactivated group is no longer assigned to new lines.
    if (group?.is_active) result[source] = toRef(group);
  }
  return result;
}

/** Revenue group id and name snapshot columns for a line; both null without a group. */
export function revenueGroupColumns(
  group: RevenueGroupRef | null | undefined,
): {
  revenue_group_id: number | null;
  revenue_group_name: string | null;
} {
  return {
    revenue_group_id: group?.id ?? null,
    revenue_group_name: group?.name ?? null,
  };
}

/** Every chosen default must be an active revenue group of the tenant. */
export async function assertDefaultRevenueGroupsValid(
  db: Db,
  tenantId: string,
  requested: Partial<Record<DefaultRevenueGroupSource, number | null>>,
): Promise<void> {
  const ids = [
    ...new Set(
      Object.values(requested).filter(
        (id): id is number => typeof id === 'number',
      ),
    ),
  ];
  if (ids.length === 0) return;
  const found = await db.revenueGroup.count({
    where: { tenant_id: tenantId, id: { in: ids }, is_active: true },
  });
  if (found === ids.length) return;
  throw new BadRequestException({
    code: DEFAULT_REVENUE_GROUP_INVALID_CODE,
    message: 'Default revenue group must be an active revenue group',
  });
}

/** Revenue group of each catalog item (by item id); items without a group are absent. */
export async function loadCatalogRevenueGroups(
  db: Pick<Prisma.TransactionClient, 'catalogItem'>,
  tenantId: string,
  catalogItemIds: readonly (string | null)[],
): Promise<Map<string, RevenueGroupRef>> {
  const ids = [
    ...new Set(catalogItemIds.filter((id): id is string => id !== null)),
  ];
  if (ids.length === 0) return new Map();
  const rows = await db.catalogItem.findMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    select: { id: true, revenue_group: { select: { id: true, name: true } } },
  });
  return new Map(
    rows.flatMap((row) =>
      row.revenue_group ? [[row.id, row.revenue_group] as const] : [],
    ),
  );
}
