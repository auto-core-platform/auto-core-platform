import type { Prisma } from '@prisma/client';
import type { PurchaseOrderReplacementRefDto } from './dto/purchase-order-response.dto.js';

const PART_SELECT = {
  select: { id: true, catalog_item: { select: { sku: true, name: true } } },
} satisfies Prisma.PurchaseOrderItemDefaultArgs;

/** Both directions of a line's replacement links (AUT-4581). */
export const REPLACEMENT_LINKS_INCLUDE = {
  replaced_by: {
    select: { replacement_id: true, quantity: true, new_item: PART_SELECT },
  },
  replaces: {
    select: { replacement_id: true, quantity: true, old_item: PART_SELECT },
  },
} satisfies Prisma.PurchaseOrderItemInclude;

type Part = Prisma.PurchaseOrderItemGetPayload<typeof PART_SELECT>;

type Link = { replacement_id: string; quantity: Prisma.Decimal };

function toRef(link: Link, part: Part): PurchaseOrderReplacementRefDto {
  return {
    replacementId: link.replacement_id,
    itemId: part.id,
    sku: part.catalog_item.sku,
    name: part.catalog_item.name,
    quantity: link.quantity.toNumber(),
  };
}

export function withReplacementLinks<
  T extends {
    items: Array<{
      replaced_by?: Array<Link & { new_item: Part }>;
      replaces?: Array<Link & { old_item: Part }>;
    }>;
  },
>(order: T) {
  return {
    ...order,
    items: order.items.map(({ replaced_by, replaces, ...item }) => ({
      ...item,
      replaced_by: (replaced_by ?? []).map((l) => toRef(l, l.new_item)),
      replaces: (replaces ?? []).map((l) => toRef(l, l.old_item)),
    })),
  };
}
