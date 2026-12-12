import type { Prisma } from '@prisma/client';

/** Usage counts shown in the deactivation hint. */
export const REVENUE_GROUP_COUNTS = {
  _count: { select: { catalog_items: true, marginRules: true } },
} satisfies Prisma.RevenueGroupInclude;

type RevenueGroupWithCounts = Prisma.RevenueGroupGetPayload<{
  include: typeof REVENUE_GROUP_COUNTS;
}>;

/** Flattens the Prisma `_count` into the response shape. */
export function toRevenueGroupResponse(group: RevenueGroupWithCounts) {
  const { _count, ...rest } = group;
  return {
    ...rest,
    catalog_item_count: _count.catalog_items,
    margin_rule_count: _count.marginRules,
  };
}

/**
 * Groups that need an accounting mapping: active ones, plus deactivated ones that articles still use
 * (those articles keep producing invoice lines with this category).
 */
export const REVENUE_GROUPS_REQUIRING_MAPPING = {
  OR: [{ is_active: true }, { catalog_items: { some: {} } }],
} satisfies Prisma.RevenueGroupWhereInput;
