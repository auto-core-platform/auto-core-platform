import { normalizeLocationCode } from '../inventory/location-mutation.helpers.js';
import {
  ImportEntityType,
  ImportRowAction,
  TransactionType,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { cell, loadImportMappingRows } from './canonical-csv-cell.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import {
  guardDryRunGroupCap,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import { planParsedCsvRowsWithBudget } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  parseMillis,
  planStockOpeningRow,
  stateKey,
  stockOpeningReference,
  type StockLocationInfo,
  type StockOpeningPlanContext,
  type StockOpeningState,
} from './stock-opening-import.logic.js';

type OpeningPosting = {
  item_id: string;
  location_id: string;
  quantity: { toString(): string };
  cost_basis: { toFixed(places: number): string } | null;
  seq: bigint;
};

function indexOpeningState(
  openings: OpeningPosting[],
  laterMovementKeys: Set<string>,
): Map<string, StockOpeningState> {
  const byKey = new Map<string, { state: StockOpeningState; seq: bigint }>();
  for (const posting of openings) {
    const key = stateKey(posting.item_id, posting.location_id);
    const entry = byKey.get(key) ?? {
      state: {
        quantityMillis: 0n,
        unitCost: null,
        hasLaterMovement: laterMovementKeys.has(key),
      },
      seq: -1n,
    };
    entry.state.quantityMillis += parseMillis(posting.quantity.toString());
    if (posting.seq > entry.seq) {
      entry.seq = posting.seq;
      entry.state.unitCost = posting.cost_basis?.toFixed(4) ?? null;
    }
    byKey.set(key, entry);
  }
  return new Map([...byKey].map(([key, entry]) => [key, entry.state]));
}

function firstOpeningSeqByKey(openings: OpeningPosting[]) {
  const first = new Map<string, bigint>();
  for (const posting of openings) {
    const key = stateKey(posting.item_id, posting.location_id);
    const seen = first.get(key);
    if (seen === undefined || posting.seq < seen) {
      first.set(key, posting.seq);
    }
  }
  return first;
}

function keysWithLaterMovement(
  openings: OpeningPosting[],
  movements: Array<{ item_id: string; location_id: string; seq: bigint }>,
): Set<string> {
  const first = firstOpeningSeqByKey(openings);
  const keys = new Set<string>();
  for (const movement of movements) {
    const key = stateKey(movement.item_id, movement.location_id);
    const opened = first.get(key);
    if (opened !== undefined && movement.seq > opened) {
      keys.add(key);
    }
  }
  return keys;
}

async function loadLedgerState(
  prisma: PrismaService,
  tenantId: string,
  cutoverDate: string,
  siteIds: string[],
  partIds: string[],
  locationIds: string[],
) {
  if (partIds.length === 0 || locationIds.length === 0) {
    return { openingByKey: new Map(), onHandMillisByKey: new Map() };
  }
  const scope = {
    tenant_id: tenantId,
    site_id: { in: siteIds },
    item_id: { in: partIds },
    location_id: { in: locationIds },
  };
  const [openings, others, stocks] = await Promise.all([
    prisma.inventoryTransaction.findMany({
      where: {
        ...scope,
        site_id: { in: siteIds },
        type: TransactionType.INITIAL_BALANCE,
        reference_id: stockOpeningReference(cutoverDate),
      },
      select: {
        item_id: true,
        location_id: true,
        quantity: true,
        cost_basis: true,
        seq: true,
      },
    }),
    prisma.inventoryTransaction.findMany({
      where: {
        ...scope,
        site_id: { in: siteIds },
        NOT: {
          type: TransactionType.INITIAL_BALANCE,
          reference_id: { startsWith: 'migration-opening:' },
        },
      },
      select: { item_id: true, location_id: true, seq: true },
    }),
    prisma.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        catalog_item_id: { in: partIds },
        location_id: { in: locationIds },
      },
      select: {
        catalog_item_id: true,
        location_id: true,
        quantity_on_hand: true,
      },
    }),
  ]);
  return {
    openingByKey: indexOpeningState(
      openings,
      keysWithLaterMovement(openings, others),
    ),
    onHandMillisByKey: new Map(
      stocks.map((stock) => [
        stateKey(stock.catalog_item_id, stock.location_id),
        parseMillis(stock.quantity_on_hand.toString()),
      ]),
    ),
  };
}

async function loadLocations(
  prisma: PrismaService,
  tenantId: string,
  siteIds: string[],
  codes: string[],
): Promise<Map<string, Map<string, StockLocationInfo>>> {
  const bySite = new Map<string, Map<string, StockLocationInfo>>();
  if (siteIds.length === 0 || codes.length === 0) {
    return bySite;
  }
  const locations = await prisma.storageLocation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      code: { in: codes },
    },
    select: {
      id: true,
      site_id: true,
      code: true,
      type: true,
      deletedAt: true,
    },
  });
  for (const location of locations) {
    const siteLocations =
      bySite.get(location.site_id) ?? new Map<string, StockLocationInfo>();
    siteLocations.set(location.code, {
      id: location.id,
      type: location.type,
      deleted: location.deletedAt !== null,
    });
    bySite.set(location.site_id, siteLocations);
  }
  return bySite;
}

async function loadParts(
  prisma: PrismaService,
  tenantId: string,
  partIds: string[],
): Promise<StockOpeningPlanContext['partById']> {
  if (partIds.length === 0) {
    return new Map();
  }
  const parts = await prisma.catalogItem.findMany({
    where: { tenant_id: tenantId, id: { in: partIds } },
    select: { id: true, sku: true, unit: true },
  });
  return new Map(parts.map(({ id, sku, unit }) => [id, { sku, unit }]));
}

async function loadContext(
  prisma: PrismaService,
  input: ImportDryRunInput,
  records: Record<string, string>[],
): Promise<StockOpeningPlanContext> {
  const { tenantId, mapping, options } = input;
  const column = (field: string) =>
    records.map((record) => cell(record, mapping, field));
  const [partMappings, sites] = await Promise.all([
    loadImportMappingRows(
      prisma,
      input,
      ImportEntityType.PART,
      'external_id',
      column('part_external_id'),
    ),
    prisma.site.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true, code: true },
    }),
  ]);
  const siteIds = sites.map((site) => site.id);
  const codes = [
    ...new Set(
      [...column('bin_code'), options.default_location_code ?? '']
        .map(normalizeLocationCode)
        .filter((code) => code !== ''),
    ),
  ];
  const locationsBySite = await loadLocations(prisma, tenantId, siteIds, codes);
  const cutoverDate = options.cutover_date ?? '';
  const locationIds = [...locationsBySite.values()].flatMap((byCode) =>
    [...byCode.values()].map((location) => location.id),
  );
  const partIds = [...new Set(partMappings.map((m) => m.entity_id))];
  const [ledger, partById] = await Promise.all([
    loadLedgerState(
      prisma,
      tenantId,
      cutoverDate,
      siteIds,
      partIds,
      locationIds,
    ),
    loadParts(prisma, tenantId, partIds),
  ]);
  return {
    cutoverDate,
    options,
    partIdByExternalId: new Map(
      partMappings.map((m) => [m.external_id, m.entity_id]),
    ),
    partById,
    siteByCode: new Map(sites.map((site) => [site.code, { id: site.id }])),
    locationsBySite,
    ...ledger,
    externalIdSeenInFile: new Map(),
    tupleSeenInFile: new Map(),
  };
}

/** Plans every row of a canonical stock_opening.csv slice against the posted opening balances. */
export async function planStockOpeningDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.STOCK_OPENING_BALANCE,
    input.planBudget,
  );
  const slice: Array<{ rowNo: number; record: Record<string, string> }> = [];
  planParsedCsvRowsWithBudget(parsed, input.planBudget, (rowNo, record) => {
    slice.push({ rowNo, record });
    return placeholder(rowNo);
  });
  const ctx = await loadContext(
    prisma,
    input,
    slice.map((entry) => entry.record),
  );
  return slice.map(({ rowNo, record }) =>
    guardDryRunGroupCap(
      oversized,
      rowNo,
      record[input.mapping.external_id ?? ''] ?? null,
      () => planStockOpeningRow(rowNo, record, input.mapping, ctx),
    ),
  );
}

function placeholder(rowNo: number): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: null,
    action: ImportRowAction.SKIP,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized: null,
  };
}
