import { ImportRowAction, type Prisma } from '@prisma/client';
import { resolveRevenueGroupId } from '../inventory/default-revenue-group.js';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import { createApplyTotals, tallyWrittenRow } from './import-totals.util.js';
import type { ImportApplyRow } from './import-type-handler.js';
import { recordImportRowBeforeSnapshot } from './import-row-snapshot.util.js';
import {
  vendorArticleSnapshot,
  vendorArticleSnapshotsJson,
  type VendorArticleSnapshot,
} from './supplier-price-list-snapshot.js';
import {
  isSupplierOnly,
  samePrice,
} from './supplier-price-list-main-supplier.js';
import {
  pickSupplierLink,
  SUPPLIER_LINK_SELECT,
  writeSupplierLink,
  costDate,
  type LinkTarget,
  type SupplierLink,
  type SupplierLinkWrite,
} from './supplier-link.js';
import type {
  ImportJobTotals,
  SupplierPriceListPreviewRow,
} from './import.types.js';

export type SupplierApplyContext = {
  tenantId: string;
  vendorId: string;
  jobId: string;
  sourceSystem: string;
};

type SupplierPrices = {
  newCost: number;
  newRetail: number;
  rrp: number | null;
};

type CatalogPriceFields = {
  id: string;
  cost_price: Prisma.Decimal | number | null;
  retail_price: Prisma.Decimal | number;
};

const PRICE_EPSILON = 0.00005;

function currentCostOf(item: CatalogPriceFields): number | null {
  return item.cost_price != null ? Number(item.cost_price) : null;
}

function resolveSupplierArticleNo(
  payload: Record<string, unknown>,
  rowExternalId: string | null,
): string {
  const raw =
    typeof payload.supplier_article_no === 'string'
      ? payload.supplier_article_no
      : typeof rowExternalId === 'string'
        ? rowExternalId
        : '';
  return raw.trim();
}

function readSupplierPrices(payload: Record<string, unknown>): SupplierPrices {
  return {
    newCost: Number(payload.cost_price),
    newRetail: Number(payload.retail_price),
    rrp: payload.rrp != null ? Number(payload.rrp) : null,
  };
}

/**
 * Checks the part still has no other brand than the row and gives a part without one the
 * confirmed brand. Returns the part's brand afterwards.
 */
async function applyRowBrand(
  tx: Prisma.TransactionClient,
  tenantId: string,
  item: { id: string; brand_id: number | null },
  payload: Record<string, unknown>,
): Promise<number | null> {
  const rowBrandId =
    typeof payload.row_brand_id === 'number' ? payload.row_brand_id : null;
  if (rowBrandId === null) return item.brand_id;
  if (item.brand_id !== null && item.brand_id !== rowBrandId) {
    throw new ApplyRowStaleError(
      'Marke des Teils wurde seit der Vorschau geändert',
    );
  }
  if (item.brand_id !== null || payload.assign_brand_id !== rowBrandId) {
    return item.brand_id;
  }
  await tx.catalogItem.update({
    where: { id: item.id, tenant_id: tenantId },
    data: { brand_id: rowBrandId },
  });
  return rowBrandId;
}

/** True when the catalog no longer holds the previewed price, nor already the new one. */
function changedSincePreview(
  current: number | null,
  previewed: number | null | undefined,
  next: number,
): boolean {
  // Undefined: the stored preview does not record this price.
  return (
    previewed !== undefined &&
    !samePrice(current, previewed) &&
    !samePrice(current, next)
  );
}

/** Another row of the same file can have set the price of this part; that is no outside change. */
async function isPriceWrittenByThisJob(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  item: CatalogPriceFields,
): Promise<boolean> {
  const own = await tx.catalogPriceHistory.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      import_job_id: ctx.jobId,
      catalog_item_id: item.id,
      new_cost: currentCostOf(item),
      new_retail: Number(item.retail_price),
    },
    select: { id: true },
  });
  return own != null;
}

/** Refuses to overwrite a price that changed in the catalog after the preview was taken. */
async function assertCatalogPricesUnchanged(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  item: CatalogPriceFields,
  payload: Record<string, unknown>,
  prices: SupplierPrices,
): Promise<void> {
  const preview = payload as Partial<SupplierPriceListPreviewRow>;
  const costChanged = changedSincePreview(
    currentCostOf(item),
    preview.old_cost_price,
    prices.newCost,
  );
  const retailChanged = changedSincePreview(
    Number(item.retail_price),
    preview.old_retail_price,
    prices.newRetail,
  );
  if (
    (!costChanged && !retailChanged) ||
    (await isPriceWrittenByThisJob(tx, ctx, item))
  ) {
    return;
  }
  throw new ApplyRowStaleError(
    costChanged
      ? 'Einkaufspreis wurde seit der Vorschau im Katalog geändert'
      : 'Verkaufspreis wurde seit der Vorschau im Katalog geändert',
  );
}

/** Writes new prices to the catalog item and a price history row, only when a price moved. */
async function updateCatalogPricesIfChanged(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  item: CatalogPriceFields,
  prices: SupplierPrices,
): Promise<boolean> {
  const currentCost = currentCostOf(item);
  const currentRetail = Number(item.retail_price);
  const costChanged =
    currentCost === null ||
    Math.abs(prices.newCost - currentCost) >= PRICE_EPSILON;
  const retailChanged =
    Math.abs(prices.newRetail - currentRetail) >= PRICE_EPSILON;
  if (!costChanged && !retailChanged) {
    return false;
  }

  await tx.catalogItem.update({
    where: { id: item.id },
    data: { cost_price: prices.newCost, retail_price: prices.newRetail },
  });
  await tx.catalogPriceHistory.create({
    data: {
      tenant_id: ctx.tenantId,
      catalog_item_id: item.id,
      old_cost: currentCost,
      new_cost: prices.newCost,
      old_retail: currentRetail,
      new_retail: prices.newRetail,
      import_job_id: ctx.jobId,
    },
  });
  return true;
}

/**
 * History row without prices: the list changed only the supplier's article. It lets the
 * undo find the article without ever touching the part's price.
 */
function offerOnlyHistory(
  ctx: SupplierApplyContext,
  catalogItemId: string,
): Prisma.CatalogPriceHistoryCreateManyInput {
  return {
    tenant_id: ctx.tenantId,
    catalog_item_id: catalogItemId,
    import_job_id: ctx.jobId,
  };
}

async function writePartPrices(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  item: CatalogPriceFields,
  payload: Record<string, unknown>,
  prices: SupplierPrices,
): Promise<void> {
  if (isSupplierOnly(payload)) {
    await tx.catalogPriceHistory.create({
      data: offerOnlyHistory(ctx, item.id),
    });
    return;
  }
  await assertCatalogPricesUnchanged(tx, ctx, item, payload, prices);
  const written = await updateCatalogPricesIfChanged(tx, ctx, item, prices);
  // A row that only confirms the brand still writes the article, which the undo must find.
  if (!written && payload.assign_brand_id != null) {
    await tx.catalogPriceHistory.create({
      data: offerOnlyHistory(ctx, item.id),
    });
  }
}

/**
 * Points the supplier's article number at a catalog item. An existing mapping of the same brand
 * is matched case-insensitively and keeps its stored spelling.
 */
async function linkVendorArticle(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  target: LinkTarget,
  articleNo: string,
  prices: SupplierPrices,
): Promise<VendorArticleSnapshot> {
  const catalogItemId = target.id;
  const existingMapping = await writeSupplierLink(tx, {
    tenant_id: ctx.tenantId,
    vendor_id: ctx.vendorId,
    vendor_article_no: articleNo,
    target,
    last_cost: prices.newCost,
    last_rrp: prices.rrp,
  });
  return vendorArticleSnapshot({
    itemId: catalogItemId,
    vendorId: ctx.vendorId,
    articleNo,
    existing: existingMapping,
    writtenCost: prices.newCost,
  });
}

async function updateSupplierArticle(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  row: ImportApplyRow,
  payload: Record<string, unknown>,
  articleNo: string,
  prices: SupplierPrices,
): Promise<{ action: ImportRowAction }> {
  if (!row.entity_id) {
    throw new ApplyRowStaleError('Artikel-ID fehlt');
  }
  const catalogItem = await tx.catalogItem.findFirst({
    where: { tenant_id: ctx.tenantId, id: row.entity_id },
  });
  if (!catalogItem) {
    throw new ApplyRowStaleError('Artikel wurde zwischenzeitlich gelöscht');
  }
  const brandId = await applyRowBrand(tx, ctx.tenantId, catalogItem, payload);

  await writePartPrices(tx, ctx, catalogItem, payload, prices);
  const snapshot = await linkVendorArticle(
    tx,
    ctx,
    { id: catalogItem.id, brandId },
    articleNo,
    prices,
  );
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.jobId,
    row.row_no,
    vendorArticleSnapshotsJson([snapshot]),
  );
  return { action: ImportRowAction.UPDATE };
}

async function createSupplierArticle(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  row: ImportApplyRow,
  payload: Record<string, unknown>,
  articleNo: string,
  prices: SupplierPrices,
): Promise<{ action: ImportRowAction }> {
  const { description, unit, ean, brandId, sku } = parseCreateFields(
    payload,
    articleNo,
  );

  const revenueGroupId = await resolveRevenueGroupId(
    tx,
    ctx.tenantId,
    undefined,
  );
  const createdItem = await tx.catalogItem.create({
    data: {
      revenue_group_id: revenueGroupId,
      tenant_id: ctx.tenantId,
      sku,
      name: description,
      cost_price: prices.newCost,
      retail_price: prices.newRetail,
      unit,
      brand_id: brandId,
      ean,
      source_system: ctx.sourceSystem,
    },
  });
  const snapshot = await linkVendorArticle(
    tx,
    ctx,
    { id: createdItem.id, brandId },
    articleNo,
    prices,
  );
  await tx.catalogPriceHistory.create({
    data: {
      tenant_id: ctx.tenantId,
      catalog_item_id: createdItem.id,
      old_cost: null,
      new_cost: prices.newCost,
      old_retail: null,
      new_retail: prices.newRetail,
      import_job_id: ctx.jobId,
    },
  });
  await tx.importJobRow.update({
    where: {
      tenant_id_import_job_id_row_no: {
        tenant_id: ctx.tenantId,
        import_job_id: ctx.jobId,
        row_no: row.row_no,
      },
    },
    data: { entity_id: createdItem.id },
  });
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.jobId,
    row.row_no,
    vendorArticleSnapshotsJson([snapshot]),
  );
  return { action: ImportRowAction.CREATE };
}

/**
 * Writes one planned supplier row inside its transaction. Returns the action that was taken,
 * which the caller uses to count created and updated rows.
 */
export async function applySupplierImportRow(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  row: ImportApplyRow,
): Promise<{ action: ImportRowAction }> {
  const payload = (row.normalized_json ?? {}) as Record<string, unknown>;
  const articleNo = resolveSupplierArticleNo(payload, row.external_id);
  const prices = readSupplierPrices(payload);

  if (row.action === ImportRowAction.UPDATE) {
    return updateSupplierArticle(tx, ctx, row, payload, articleNo, prices);
  }
  if (row.action === ImportRowAction.CREATE) {
    return createSupplierArticle(tx, ctx, row, payload, articleNo, prices);
  }
  return { action: row.action };
}

type ParsedChunkUpdate = {
  kind: 'update';
  rowNo: number;
  entityId: string;
  payload: Record<string, unknown>;
  articleNo: string;
  prices: SupplierPrices;
};

type ParsedChunkCreate = {
  kind: 'create';
  rowNo: number;
  articleNo: string;
  prices: SupplierPrices;
  description: string;
  unit: string;
  brandId: number | null;
  ean: string | null;
  /** The article number, or prefixed when another brand holds it. */
  sku: string;
};

type ParsedSupplierChunk = {
  counts: ImportJobTotals;
  operations: Array<ParsedChunkUpdate | ParsedChunkCreate>;
  updates: ParsedChunkUpdate[];
  creates: ParsedChunkCreate[];
};

function parseCreateFields(
  payload: Record<string, unknown>,
  articleNo: string,
) {
  const description =
    typeof payload.description === 'string'
      ? payload.description.trim()
      : articleNo;
  const unit =
    typeof payload.unit === 'string' && payload.unit.trim()
      ? payload.unit.trim()
      : 'pcs';
  const ean =
    typeof payload.ean === 'string' && payload.ean.trim()
      ? payload.ean.trim()
      : null;
  const brandId = payload.brand_id != null ? Number(payload.brand_id) : null;
  const sku =
    typeof payload.sku === 'string' && payload.sku ? payload.sku : articleNo;
  return { description, unit, ean, brandId, sku };
}

function parseSupplierChunkRows(chunk: ImportApplyRow[]): ParsedSupplierChunk {
  const counts = createApplyTotals(0);
  const operations: Array<ParsedChunkUpdate | ParsedChunkCreate> = [];
  const updates: ParsedChunkUpdate[] = [];
  const creates: ParsedChunkCreate[] = [];

  for (const row of chunk) {
    if (row.action === ImportRowAction.ERROR) {
      counts.error += 1;
      continue;
    }
    if (row.action === ImportRowAction.SKIP) {
      counts.skip += 1;
      continue;
    }
    const payload = (row.normalized_json ?? {}) as Record<string, unknown>;
    const articleNo = resolveSupplierArticleNo(payload, row.external_id);
    const prices = readSupplierPrices(payload);
    if (row.action === ImportRowAction.UPDATE) {
      if (!row.entity_id) {
        throw new ApplyRowStaleError('Artikel-ID fehlt');
      }
      const entry: ParsedChunkUpdate = {
        kind: 'update',
        rowNo: row.row_no,
        entityId: row.entity_id,
        payload,
        articleNo,
        prices,
      };
      operations.push(entry);
      updates.push(entry);
      counts.update += 1;
    } else if (row.action === ImportRowAction.CREATE) {
      const fields = parseCreateFields(payload, articleNo);
      const entry: ParsedChunkCreate = {
        kind: 'create',
        rowNo: row.row_no,
        articleNo,
        prices,
        ...fields,
      };
      operations.push(entry);
      creates.push(entry);
      counts.create += 1;
    } else {
      tallyWrittenRow(counts, row.action);
    }
  }
  return { counts, operations, updates, creates };
}

async function loadSupplierChunkLookups(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  updates: ParsedChunkUpdate[],
  creates: ParsedChunkCreate[],
) {
  const entityIds = [...new Set(updates.map((u) => u.entityId))];
  const existingItems =
    entityIds.length > 0
      ? await tx.catalogItem.findMany({
          where: { tenant_id: ctx.tenantId, id: { in: entityIds } },
          select: {
            id: true,
            cost_price: true,
            retail_price: true,
            brand_id: true,
          },
        })
      : [];
  const itemById = new Map<string, ChunkItem>(
    existingItems.map((item) => [item.id, { ...item }]),
  );
  for (const entry of updates) {
    const item = itemById.get(entry.entityId);
    if (!item) {
      throw new ApplyRowStaleError('Artikel wurde zwischenzeitlich gelöscht');
    }
    item.brand_id = await applyRowBrand(tx, ctx.tenantId, item, entry.payload);
    if (!isSupplierOnly(entry.payload)) {
      await assertCatalogPricesUnchanged(
        tx,
        ctx,
        item,
        entry.payload,
        entry.prices,
      );
    }
  }

  const uniqueArticleNos = [
    ...new Set([...updates, ...creates].map((op) => op.articleNo)),
  ];
  const existingVendorArticles =
    uniqueArticleNos.length > 0
      ? await tx.vendorArticle.findMany({
          where: {
            tenant_id: ctx.tenantId,
            vendor_id: ctx.vendorId,
            OR: uniqueArticleNos.map((articleNo) => ({
              vendor_article_no: { equals: articleNo, mode: 'insensitive' },
            })),
          },
          select: SUPPLIER_LINK_SELECT,
        })
      : [];
  return { itemById, links: existingVendorArticles };
}

async function createSupplierChunkItems(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  creates: ParsedChunkCreate[],
  snapshotsJson: (
    createdIdBySku: Map<string, string>,
  ) => Prisma.InputJsonObject,
): Promise<Map<string, string>> {
  if (creates.length === 0) {
    return new Map();
  }
  const revenueGroupId = await resolveRevenueGroupId(
    tx,
    ctx.tenantId,
    undefined,
  );
  const createdItems = await tx.catalogItem.createManyAndReturn({
    data: creates.map((entry) => ({
      revenue_group_id: revenueGroupId,
      tenant_id: ctx.tenantId,
      sku: entry.sku,
      name: entry.description,
      cost_price: entry.prices.newCost,
      retail_price: entry.prices.newRetail,
      unit: entry.unit,
      brand_id: entry.brandId,
      ean: entry.ean,
      source_system: ctx.sourceSystem,
    })),
    select: { id: true, sku: true },
  });
  const createdIdBySku = new Map(createdItems.map((c) => [c.sku, c.id]));
  const snapshots = snapshotsJson(createdIdBySku);
  await chunkedPromiseAll(creates, (entry) =>
    tx.importJobRow.update({
      where: {
        tenant_id_import_job_id_row_no: {
          tenant_id: ctx.tenantId,
          import_job_id: ctx.jobId,
          row_no: entry.rowNo,
        },
      },
      data: {
        entity_id: createdIdBySku.get(entry.sku)!,
        ...(entry === creates[0] ? { before_snapshot_json: snapshots } : {}),
      },
    }),
  );
  return createdIdBySku;
}

type ChunkItem = CatalogPriceFields & { brand_id: number | null };

/** The part each operation writes to, and the supplier link it takes over. */
function planChunkLinks(
  parsed: ParsedSupplierChunk,
  links: SupplierLink[],
  itemById: Map<string, ChunkItem>,
  createdIdBySku: Map<string, string>,
): Array<{
  op: ParsedChunkUpdate | ParsedChunkCreate;
  target: LinkTarget;
  existing: SupplierLink | undefined;
}> {
  return parsed.operations.map((op) => {
    const target =
      op.kind === 'create'
        ? { id: createdIdBySku.get(op.sku)!, brandId: op.brandId }
        : { id: op.entityId, brandId: itemById.get(op.entityId)!.brand_id };
    const sameNo = links.filter(
      (link) =>
        link.vendor_article_no.toLowerCase() === op.articleNo.toLowerCase(),
    );
    return { op, target, existing: pickSupplierLink(sameNo, target) };
  });
}

/** One write per supplier link; the last row of a chunk wins. */
function supplierLinkWrites(
  ctx: SupplierApplyContext,
  planned: ReturnType<typeof planChunkLinks>,
): SupplierLinkWrite[] {
  const writes = new Map<string, SupplierLinkWrite>();
  for (const { op, target, existing } of planned) {
    writes.set(
      existing?.id ?? JSON.stringify([op.articleNo.toLowerCase(), target.id]),
      {
        id: existing?.id,
        data: {
          tenant_id: ctx.tenantId,
          vendor_id: ctx.vendorId,
          catalog_item_id: target.id,
          vendor_article_no: existing?.vendor_article_no ?? op.articleNo,
          last_cost: op.prices.newCost,
          last_rrp: op.prices.rrp,
          ...costDate(existing?.last_cost, op.prices.newCost),
        },
      },
    );
  }
  return [...writes.values()];
}

function buildSupplierChunkWrites(
  ctx: SupplierApplyContext,
  parsed: ParsedSupplierChunk,
  itemById: Map<string, CatalogPriceFields>,
  planned: ReturnType<typeof planChunkLinks>,
) {
  const catalogUpdatesById = new Map<
    string,
    { id: string; newCost: number; newRetail: number }
  >();
  const priceHistoryCreates: Prisma.CatalogPriceHistoryCreateManyInput[] = [];

  for (const { op, target } of planned) {
    if (op.kind === 'create') {
      priceHistoryCreates.push({
        tenant_id: ctx.tenantId,
        catalog_item_id: target.id,
        old_cost: null,
        new_cost: op.prices.newCost,
        old_retail: null,
        new_retail: op.prices.newRetail,
        import_job_id: ctx.jobId,
      });
      continue;
    }

    const item = itemById.get(op.entityId)!;
    if (isSupplierOnly(op.payload)) {
      priceHistoryCreates.push(offerOnlyHistory(ctx, item.id));
      continue;
    }
    const currentCost = currentCostOf(item);
    const currentRetail = Number(item.retail_price);
    const costChanged =
      currentCost === null ||
      Math.abs(op.prices.newCost - currentCost) >= PRICE_EPSILON;
    const retailChanged =
      Math.abs(op.prices.newRetail - currentRetail) >= PRICE_EPSILON;
    if (costChanged || retailChanged) {
      catalogUpdatesById.set(item.id, {
        id: item.id,
        newCost: op.prices.newCost,
        newRetail: op.prices.newRetail,
      });
      priceHistoryCreates.push({
        tenant_id: ctx.tenantId,
        catalog_item_id: item.id,
        old_cost: currentCost,
        new_cost: op.prices.newCost,
        old_retail: currentRetail,
        new_retail: op.prices.newRetail,
        import_job_id: ctx.jobId,
      });
      item.cost_price = op.prices.newCost;
      item.retail_price = op.prices.newRetail;
    } else if (op.payload.assign_brand_id != null) {
      priceHistoryCreates.push(offerOnlyHistory(ctx, item.id));
    }
  }

  const writes = supplierLinkWrites(ctx, planned);
  return {
    catalogUpdates: [...catalogUpdatesById.values()],
    priceHistoryCreates,
    vendorCreates: writes.filter((w) => !w.id).map((w) => w.data),
    vendorUpdates: writes.filter((w) => w.id),
  };
}

/**
 * Applies a chunk of planned supplier rows inside one transaction using batched
 * findMany / createManyAndReturn / createMany and bounded-concurrency updates.
 */
export async function applySupplierImportChunk(
  tx: Prisma.TransactionClient,
  ctx: SupplierApplyContext,
  chunk: ImportApplyRow[],
): Promise<ImportJobTotals> {
  const parsed = parseSupplierChunkRows(chunk);
  if (parsed.updates.length === 0 && parsed.creates.length === 0) {
    return parsed.counts;
  }

  const { itemById, links } = await loadSupplierChunkLookups(
    tx,
    ctx,
    parsed.updates,
    parsed.creates,
  );
  const snapshotsJson = (createdIds: Map<string, string>) =>
    vendorArticleSnapshotsJson(
      planChunkLinks(parsed, links, itemById, createdIds).map(
        ({ op, target, existing }) =>
          vendorArticleSnapshot({
            itemId: target.id,
            vendorId: ctx.vendorId,
            articleNo: op.articleNo,
            existing,
            writtenCost: op.prices.newCost,
          }),
      ),
    );
  const createdIdBySku = await createSupplierChunkItems(
    tx,
    ctx,
    parsed.creates,
    snapshotsJson,
  );
  // Without new articles no row is written anyway, so the first updated one carries them.
  if (parsed.creates.length === 0) {
    await recordImportRowBeforeSnapshot(
      tx,
      ctx.tenantId,
      ctx.jobId,
      parsed.updates[0].rowNo,
      snapshotsJson(createdIdBySku),
    );
  }
  const writes = buildSupplierChunkWrites(
    ctx,
    parsed,
    itemById,
    planChunkLinks(parsed, links, itemById, createdIdBySku),
  );

  if (writes.catalogUpdates.length > 0) {
    await chunkedPromiseAll(writes.catalogUpdates, (u) =>
      tx.catalogItem.update({
        where: { id: u.id },
        data: { cost_price: u.newCost, retail_price: u.newRetail },
      }),
    );
  }
  if (writes.priceHistoryCreates.length > 0) {
    await tx.catalogPriceHistory.createMany({
      data: writes.priceHistoryCreates,
    });
  }
  if (writes.vendorCreates.length > 0) {
    await tx.vendorArticle.createMany({ data: writes.vendorCreates });
  }
  if (writes.vendorUpdates.length > 0) {
    await chunkedPromiseAll(writes.vendorUpdates, (u) =>
      tx.vendorArticle.update({
        where: { id: u.id },
        data: {
          catalog_item_id: u.data.catalog_item_id,
          last_cost: u.data.last_cost,
          last_rrp: u.data.last_rrp,
          last_cost_at: u.data.last_cost_at,
        },
      }),
    );
  }
  return parsed.counts;
}
