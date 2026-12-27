import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const CATALOG_ITEM_INACTIVE_CODE = 'CATALOG_ITEM_INACTIVE';
export const CATALOG_ITEM_IN_USE_CODE = 'CATALOG_ITEM_IN_USE';

/**
 * Parts offered in search and pickers (AUT-3143): active ones, and deactivated ones while any
 * stock of the tenant is left (those stay sellable).
 */
function visibleCatalogItemWhere(
  tenantId: string,
): Prisma.CatalogItemWhereInput {
  return {
    OR: [
      { deactivated_at: null },
      {
        stocks: {
          some: { tenant_id: tenantId, quantity_on_hand: { gt: 0 } },
        },
      },
    ],
  };
}

/**
 * Markers of a deactivated part in the inventory answers. `discontinued` follows the visibility rule
 * above (stock at any site, reserved or not), so it needs the `_count` of stocks with quantity.
 */
export function deactivationMarks(item: {
  deactivated_at?: Date | null;
  _count?: { stocks: number };
}): { inactive?: true; discontinued?: true } {
  if (!item.deactivated_at) return {};
  return {
    inactive: true,
    ...(item._count?.stocks ? { discontinued: true } : {}),
  };
}

/** Search result marker of a deactivated part, "Auslaufteil" in the UI. */
export function discontinuedMark(item: { deactivated_at?: Date | null }): {
  discontinued?: true;
} {
  return item.deactivated_at ? { discontinued: true } : {};
}

/** `where` narrowed to the parts that search and pickers may offer. */
export function onlyVisibleCatalogItems(
  tenantId: string,
  where: Prisma.CatalogItemWhereInput,
): Prisma.CatalogItemWhereInput {
  const and = where.AND ? [where.AND].flat() : [];
  return { ...where, AND: [...and, visibleCatalogItemWhere(tenantId)] };
}

/** A deactivated part can no longer be put on a new supplier order line. */
export async function assertCatalogItemsOrderable(
  db: Pick<Prisma.TransactionClient, 'catalogItem'>,
  tenantId: string,
  itemIds: readonly string[],
): Promise<void> {
  const inactive = await db.catalogItem.findFirst({
    where: {
      tenant_id: tenantId,
      id: { in: [...itemIds] },
      deactivated_at: { not: null },
    },
    select: { sku: true },
  });
  if (inactive) {
    throw new ConflictException({
      code: CATALOG_ITEM_INACTIVE_CODE,
      message: `Part ${inactive.sku} is deactivated and cannot be ordered`,
    });
  }
}
