import { LocationType, Prisma } from '@prisma/client';
import {
  findChainEndIds,
  MAX_SUPERSESSION_HOPS,
} from '../inventory/inventory-chain-ends.js';
import {
  discontinuedMark,
  onlyVisibleCatalogItems,
} from '../inventory/catalog-item-lifecycle.js';

/** A stock part as the order search reads it, with the stock bins of the active site. */
export function catalogPartSelect(tenantId: string, siteId: string) {
  return {
    id: true,
    sku: true,
    name: true,
    cost_price: true,
    deactivated_at: true,
    retail_price: true,
    superseded_by_id: true,
    brand: { select: { name: true } },
    stocks: {
      where: {
        tenant_id: tenantId,
        location: {
          tenant_id: tenantId,
          site_id: siteId,
          type: {
            notIn: [
              LocationType.staging_tote,
              LocationType.in_transit,
              LocationType.blocked,
            ],
          },
        },
      },
      select: {
        quantity_on_hand: true,
        quantity_reserved: true,
        location: { select: { code: true, type: true, deletedAt: true } },
      },
      orderBy: [{ location: { code: 'asc' } }],
    },
  } satisfies Prisma.CatalogItemSelect;
}

export type CatalogPartRow = Prisma.CatalogItemGetPayload<{
  select: ReturnType<typeof catalogPartSelect>;
}>;

/** One part hit of the order search. */
export interface CatalogPartResult {
  id: string;
  catalogItemId: string | null;
  supplierPartNumber: string;
  oemNumber: string | null;
  description: string;
  brand: string | null;
  quantityOnHand: number;
  quantityFree: number;
  binLocation: string | null;
  costPrice: number | null;
  retailPrice: number | null;
  discontinued?: boolean;
  supersededBy?: {
    catalogItemId: string;
    supplierPartNumber: string;
    quantityOnHand: number;
  };
}

export function toCatalogPart(item: CatalogPartRow): CatalogPartResult {
  const quantityOnHand = item.stocks.reduce(
    (sum, stock) => sum + Number(stock.quantity_on_hand),
    0,
  );
  // Free as the reservation counts it: bins only, each at least 0.
  const quantityFree = item.stocks
    .filter(
      ({ location }) =>
        location.type === LocationType.bin && !location.deletedAt,
    )
    .reduce(
      (sum, stock) =>
        sum.add(
          Prisma.Decimal.max(
            stock.quantity_on_hand.sub(stock.quantity_reserved),
            0,
          ),
        ),
      new Prisma.Decimal(0),
    )
    .toNumber();
  const preferredLocation = item.stocks.find(
    (stock) => Number(stock.quantity_on_hand) > 0,
  );
  return {
    id: item.id,
    catalogItemId: item.id,
    supplierPartNumber: item.sku,
    oemNumber: null,
    description: item.name,
    ...discontinuedMark(item),
    brand: item.brand?.name ?? null,
    quantityOnHand,
    quantityFree,
    binLocation: preferredLocation?.location.code ?? null,
    costPrice: item.cost_price === null ? null : Number(item.cost_price),
    retailPrice: Number(item.retail_price),
  };
}

/** What a superseded part says about the last part of its chain (AUT-4058). */
export function supersededByMark(
  successor: CatalogPartRow | undefined,
): Pick<CatalogPartResult, 'supersededBy'> {
  if (!successor) return {};
  const part = toCatalogPart(successor);
  return {
    supersededBy: {
      catalogItemId: part.id,
      supplierPartNumber: part.supplierPartNumber,
      quantityOnHand: part.quantityOnHand,
    },
  };
}

/**
 * Last part of the supersession chain per superseded part, keyed by the old part's id. A loop, a chain over the hop
 * limit and an end that search does not offer (deactivated without stock) give none.
 */
export async function loadPartSuccessors(
  db: { catalogItem: Prisma.TransactionClient['catalogItem'] },
  tenantId: string,
  siteId: string,
  parts: ReadonlyArray<{ id: string; superseded_by_id: string | null }>,
): Promise<Map<string, CatalogPartRow>> {
  const endIds = await findChainEndIds(
    db,
    tenantId,
    parts.map((part) => ({
      id: part.id,
      superseded_by: part.superseded_by_id
        ? { id: part.superseded_by_id }
        : null,
    })),
    MAX_SUPERSESSION_HOPS,
  );
  if (!endIds.size) return new Map();
  const rows = await db.catalogItem.findMany({
    where: onlyVisibleCatalogItems(tenantId, {
      tenant_id: tenantId,
      id: { in: [...new Set(endIds.values())] },
    }),
    select: catalogPartSelect(tenantId, siteId),
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return new Map(
    [...endIds].flatMap(([startId, endId]) => {
      const end = byId.get(endId);
      return end ? [[startId, end]] : [];
    }),
  );
}

/** The current part of a chain stands before the old one, also when the typed text does not match it. */
export function successorsFirst<T extends { id: string }>(
  parts: readonly T[],
  successors: ReadonlyMap<string, T>,
): T[] {
  const ordered = new Map<string, T>();
  for (const part of parts) {
    const successor = successors.get(part.id);
    if (successor) ordered.set(successor.id, successor);
    ordered.set(part.id, part);
  }
  return [...ordered.values()];
}
