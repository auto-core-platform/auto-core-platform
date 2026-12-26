import { Prisma } from '@prisma/client';

/** Catalog rows as the pricing loader reads them: every asked part at one sales price. */
export function pricedCatalogRows(
  where: { id?: { in?: string[] } } | undefined,
  retailPrice: string,
) {
  return (where?.id?.in ?? []).map((id) => ({
    id,
    brand_id: null,
    parts_group_id: null,
    revenue_group_id: null,
    cost_price: null,
    retail_price: new Prisma.Decimal(retailPrice),
  }));
}
