import { ImportRowAction, Prisma } from '@prisma/client';
import type { CatalogPriceHistory } from '@prisma/client';
import { checkEntitiesUndoEligibility } from './import-undo.guard.js';
import {
  isUndoBlocked,
  type UndoPlanParams,
  type UndoPricePlanItem,
} from './import-undo-plan.js';
import {
  UNDO_BLOCKED_REASONS,
  type ImportUndoEligibility,
  type UndoGuardPrismaClient,
} from './import-undo.types.js';
import {
  readVendorArticleSnapshots,
  type VendorArticleSnapshot,
} from './supplier-price-list-snapshot.js';
import { flagForeignOffers } from './import-undo-foreign-offers.js';
import { isOfferOnlyHistory } from './supplier-price-list-main-supplier.js';

type ImportedArticle = {
  created: boolean;
  vendorSnapshots: VendorArticleSnapshot[];
};

/**
 * Plans one supplier price-list batch, once per article: several lines of a list may hit the
 * same article. Articles the import created are removed (only without movements); all others get
 * the prices from before the job back. Blocked articles keep their history rows, so the caller's
 * keyset cursor is what guarantees every entry is visited.
 */
export async function planUndoPriceEntries(
  client: UndoGuardPrismaClient,
  params: UndoPlanParams,
  batch: CatalogPriceHistory[],
): Promise<UndoPricePlanItem[]> {
  const ids = [...new Set(batch.map((history) => history.catalog_item_id))];
  const histories = await client.catalogPriceHistory.findMany({
    where: {
      tenant_id: params.tenantId,
      import_job_id: params.jobId,
      catalog_item_id: { in: ids },
    },
    orderBy: { id: 'asc' },
  });
  const articles = await findImportedArticles(client, params, ids);
  const eligibility = await checkArticles(client, params, ids, articles);
  return ids.flatMap((id) => {
    const own = histories.filter((history) => history.catalog_item_id === id);
    // An earlier entry of the same batch may already have undone the article.
    if (own.length === 0) {
      return [];
    }
    return planArticle(
      own,
      articles.get(id),
      eligibility.get(id),
      params.confirmedEntityIds,
    );
  });
}

async function findImportedArticles(
  client: UndoGuardPrismaClient,
  params: UndoPlanParams,
  ids: string[],
): Promise<Map<string, ImportedArticle>> {
  const job = { tenant_id: params.tenantId, import_job_id: params.jobId };
  const createdRows = await client.importJobRow.findMany({
    where: {
      ...job,
      action: ImportRowAction.CREATE,
      entity_id: { in: ids },
    },
    select: { entity_id: true },
  });
  // One row per applied chunk carries the snapshots, whichever articles it wrote.
  const snapshotRows = await client.importJobRow.findMany({
    where: { ...job, before_snapshot_json: { not: Prisma.DbNull } },
    orderBy: { row_no: 'asc' },
    select: { before_snapshot_json: true },
  });
  const snapshots = snapshotRows.flatMap((row) =>
    readVendorArticleSnapshots(row.before_snapshot_json),
  );
  const created = new Set(createdRows.map((row) => row.entity_id));
  return new Map(
    ids.map((id) => [
      id,
      {
        created: created.has(id),
        vendorSnapshots: snapshots.filter((entry) => entry.item_id === id),
      },
    ]),
  );
}

async function checkArticles(
  client: UndoGuardPrismaClient,
  params: UndoPlanParams,
  ids: string[],
  articles: Map<string, ImportedArticle>,
): Promise<Map<string, ImportUndoEligibility>> {
  const eligibility = new Map<string, ImportUndoEligibility>();
  for (const created of [true, false]) {
    const checked = await checkEntitiesUndoEligibility(
      client,
      params.tenantId,
      'CATALOG_ITEM',
      ids.filter((id) => (articles.get(id)?.created ?? false) === created),
      params.appliedAt,
      { skipReferences: !created },
    );
    checked.forEach((value, id) => eligibility.set(id, value));
  }
  await flagForeignOffers(
    client,
    params,
    ids.filter((id) => articles.get(id)?.created),
    articles,
    eligibility,
  );
  return eligibility;
}

type PricePair = { cost: unknown; retail: unknown };

const pairKey = ({ cost, retail }: PricePair): string =>
  [cost, retail].map((v) => (v == null ? '' : Number(v))).join('|');

/**
 * The history row holding the prices from before the job. Rows of one article chain old to new
 * and share their timestamp, so the start is the old pair written less often than it was
 * replaced. A chain that ends where it began has no such pair: its start is the current price.
 */
function findOriginalHistory(
  histories: CatalogPriceHistory[],
  current: PricePair,
): CatalogPriceHistory {
  const balance = new Map<string, number>();
  const count = (pair: PricePair, delta: number) =>
    balance.set(pairKey(pair), (balance.get(pairKey(pair)) ?? 0) + delta);
  for (const history of histories) {
    count({ cost: history.old_cost, retail: history.old_retail }, 1);
    count({ cost: history.new_cost, retail: history.new_retail }, -1);
  }
  const startsAt = (match: (key: string) => boolean) =>
    histories.find((history) =>
      match(pairKey({ cost: history.old_cost, retail: history.old_retail })),
    );
  return (
    startsAt((key) => (balance.get(key) ?? 0) > 0) ??
    startsAt((key) => key === pairKey(current)) ??
    histories[0]
  );
}

/** The part's price was never written, so a later change of the part is no conflict. */
function planOfferOnly(
  item: Omit<UndoPricePlanItem, 'action' | 'reason'>,
  check: ImportUndoEligibility | undefined,
): UndoPricePlanItem {
  return check?.entity
    ? { ...item, action: 'restore' }
    : { ...item, action: null, reason: UNDO_BLOCKED_REASONS.ENTITY_NOT_FOUND };
}

function planArticle(
  histories: CatalogPriceHistory[],
  article: ImportedArticle | undefined,
  check: ImportUndoEligibility | undefined,
  confirmedEntityIds: Set<string>,
): UndoPricePlanItem {
  const prices = (check?.entity ?? {}) as {
    cost_price?: unknown;
    retail_price?: unknown;
  };
  const history = findOriginalHistory(histories, {
    cost: prices.cost_price,
    retail: prices.retail_price,
  });
  const key = history.catalog_item_id;
  const created = article?.created ?? false;
  const item = {
    history,
    histories,
    key,
    created,
    vendorSnapshots: article?.vendorSnapshots ?? [],
    entity: check?.entity,
  };
  const block = (reason: string) => ({ ...item, action: null, reason });
  if (histories.every(isOfferOnlyHistory)) {
    return planOfferOnly(item, check);
  }
  if (!created && history.old_cost == null && history.old_retail == null) {
    return block(UNDO_BLOCKED_REASONS.MISSING_BEFORE_SNAPSHOT);
  }
  if (!check) {
    return block(UNDO_BLOCKED_REASONS.ENTITY_NOT_FOUND);
  }
  if (isUndoBlocked(check, key, confirmedEntityIds)) {
    return block(check.reason ?? UNDO_BLOCKED_REASONS.UNKNOWN);
  }
  return { ...item, action: created ? 'delete' : 'restore' };
}
