import {
  InventoryCountStatus,
  Prisma,
  StockAdjustmentValueSource,
} from '@prisma/client';
import type {
  InventoryCountEntryResponseDto,
  InventoryCountLineResponseDto,
  InventoryCountResponseDto,
} from './dto/inventory-count-response.dto.js';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import { compareCountLineOrder } from './inventory-count-line-order.js';
import type { CountLineState } from './inventory-count-posting.service.js';
import { isCountImplausible } from './inventory-count-plausibility.js';
import {
  stagingLineKey,
  type LineStagingContext,
} from './inventory-count-staging.helpers.js';

/** AUT-2131: `employees` is filtered by tenant in SQL and in `resolveActorLabel`, name resolution: employee name → first/last name, never the email (AUT-2558). */
export function userLabelSelect(tenantId: string) {
  return {
    firstName: true,
    lastName: true,
    employees: {
      where: { tenant_id: tenantId },
      select: { tenant_id: true, name: true },
    },
  } as const;
}

const USER_LABEL_SELECT = {
  firstName: true,
  lastName: true,
  employees: { select: { tenant_id: true, name: true } },
} as const;

const ACTOR_SELECT = { select: USER_LABEL_SELECT } as const;

/** AUT-2122: who created, opened, completed, posted and cancelled a count. */
export function inventoryCountActorInclude(tenantId: string) {
  const actor = { select: userLabelSelect(tenantId) } as const;
  return {
    created_by: actor,
    opened_by: actor,
    completed_by: actor,
    posted_by: actor,
    cancelled_by: actor,
    root_location: { select: { code: true } },
  } satisfies Prisma.InventoryCountInclude;
}

export function inventoryCountInclude(tenantId: string) {
  const actor = { select: userLabelSelect(tenantId) } as const;
  return {
    ...inventoryCountActorInclude(tenantId),
    lines: {
      include: {
        catalog_item: {
          select: {
            sku: true,
            name: true,
            unit: true,
            ean: true,
            oem_normalized: true,
          },
        },
        location: { select: { code: true, type: true } },
        entries: {
          orderBy: [{ createdAt: 'asc' }],
          include: {
            counted_by: actor,
          },
        },
      },
    },
  } satisfies Prisma.InventoryCountInclude;
}

/** @deprecated Prefer `inventoryCountActorInclude(tenantId)` so nested employee reads are filtered by tenant. */
export const INVENTORY_COUNT_ACTOR_INCLUDE = {
  created_by: ACTOR_SELECT,
  opened_by: ACTOR_SELECT,
  completed_by: ACTOR_SELECT,
  posted_by: ACTOR_SELECT,
  cancelled_by: ACTOR_SELECT,
  root_location: { select: { code: true } },
} satisfies Prisma.InventoryCountInclude;

/** @deprecated Prefer `inventoryCountInclude(tenantId)` so nested employee reads are filtered by tenant. */
export const INVENTORY_COUNT_INCLUDE = {
  ...INVENTORY_COUNT_ACTOR_INCLUDE,
  lines: {
    include: {
      catalog_item: {
        select: {
          sku: true,
          name: true,
          unit: true,
          ean: true,
          oem_normalized: true,
        },
      },
      location: { select: { code: true, type: true } },
      entries: {
        orderBy: [{ createdAt: 'asc' }],
        include: {
          counted_by: ACTOR_SELECT,
        },
      },
    },
  },
} satisfies Prisma.InventoryCountInclude;

export type InventoryCountWithLines = Prisma.InventoryCountGetPayload<{
  include: typeof INVENTORY_COUNT_INCLUDE;
}>;

/** Unit value a line's difference is booked at (open counts) or was booked at (posted), by `itemId|locationId`. */
export type LineCostByKey = ReadonlyMap<
  string,
  { unitCost: string; valueSource: StockAdjustmentValueSource }
>;

export const lineCostKey = (itemId: string, locationId: string): string =>
  `${itemId}|${locationId}`;

type LineRow = InventoryCountWithLines['lines'][number];

/** A blind count hides the expected quantity until counting is over. */
function isExpectedHidden(count: InventoryCountWithLines): boolean {
  return (
    count.blind_count &&
    (count.status === InventoryCountStatus.DRAFT ||
      count.status === InventoryCountStatus.OPEN ||
      count.status === InventoryCountStatus.COUNTING)
  );
}

function actorLabel(
  user: Parameters<typeof resolveActorLabel>[0],
  tenantId: string,
): string | null {
  return resolveActorLabel(user, tenantId);
}

function serializeEntry(
  entry: LineRow['entries'][number],
  tenantId: string,
): InventoryCountEntryResponseDto {
  return {
    id: entry.id,
    quantity: entry.quantity.toString(),
    countedAt: entry.counted_at.toISOString(),
    createdAt: entry.createdAt.toISOString(),
    countedByUserId: entry.counted_by_user_id,
    countedByUserName: actorLabel(entry.counted_by, tenantId),
    installationId: entry.installation_id,
    assumedZero: entry.assumed_zero,
    ledgerSeqAtCount: entry.ledger_seq_at_count.toString(),
  };
}

function serializeLineState(
  state: CountLineState | undefined,
  hideExpected: boolean,
) {
  if (hideExpected || !state) {
    return {
      onHandAtCount: null,
      bookingDifference: null,
      movedBetweenCountAndEntry: null,
      alreadyBookedByCountNumber: state?.alreadyBookedBy ?? null,
    };
  }
  const moved = state.movedBetweenCountAndEntry;
  return {
    onHandAtCount: state.onHandAtCount.toString(),
    bookingDifference: state.difference.toString(),
    movedBetweenCountAndEntry:
      moved && !moved.isZero() ? moved.toString() : null,
    alreadyBookedByCountNumber: state.alreadyBookedBy ?? null,
  };
}

function serializeLine(
  line: LineRow,
  hideExpected: boolean,
  state: CountLineState | undefined,
  costs: LineCostByKey | undefined,
  staging: LineStagingContext | undefined,
  tenantId: string,
): InventoryCountLineResponseDto {
  const cost = costs?.get(lineCostKey(line.catalog_item_id, line.location_id));
  return {
    id: line.id,
    catalogItemId: line.catalog_item_id,
    sku: line.catalog_item.sku,
    itemName: line.catalog_item.name,
    unit: line.catalog_item.unit,
    ean: line.catalog_item.ean ?? null,
    oemNormalized: line.catalog_item.oem_normalized ?? [],
    locationId: line.location_id,
    locationCode: line.location.code,
    expectedQtySnapshot: hideExpected
      ? null
      : line.expected_qty_snapshot.toString(),
    unitCost: cost?.unitCost ?? null,
    unitCostSource: cost?.valueSource ?? null,
    addedOnScanner: line.added_on_scanner,
    addedOnWeb: line.added_on_web,
    recountRequested: line.recount_requested,
    implausible: isCountImplausible(line.expected_qty_snapshot, line.entries),
    countedQty: line.counted_qty?.toString() ?? null,
    ...serializeLineState(state, hideExpected),
    stagingOrderId: staging?.stagingOrderId ?? null,
    stagingOrderNumber: staging?.stagingOrderNumber ?? null,
    hasStagedParts: staging?.hasStagedParts ?? false,
    entries: line.entries.map((entry) => serializeEntry(entry, tenantId)),
  };
}

/** Line totals of a list row, whose lines are not loaded. */
export interface InventoryCountProgress {
  lineCount: number;
  countedLineCount: number;
}

export function serializeInventoryCount(
  count: InventoryCountWithLines,
  progress?: InventoryCountProgress,
  states?: ReadonlyMap<string, CountLineState>,
  costs?: LineCostByKey,
  stagingContext?: ReadonlyMap<string, LineStagingContext>,
): InventoryCountResponseDto {
  const hideExpected = isExpectedHidden(count);
  return {
    id: count.id,
    countNumber: count.count_number,
    siteId: count.site_id,
    description: count.description,
    scope: count.scope,
    rootLocationId: count.root_location_id,
    rootLocationCode: count.root_location?.code ?? null,
    itemIds: count.item_ids,
    effectiveDate: count.effective_date.toISOString().slice(0, 10),
    blindCount: count.blind_count,
    status: count.status,
    version: count.version,
    finishedCounterIds: count.finished_counter_ids,
    openedAt: count.opened_at?.toISOString() ?? null,
    completedAt: count.completed_at?.toISOString() ?? null,
    postedAt: count.posted_at?.toISOString() ?? null,
    postingDate: count.posting_date?.toISOString().slice(0, 10) ?? null,
    cancelledAt: count.cancelled_at?.toISOString() ?? null,
    createdByName: actorLabel(count.created_by, count.tenant_id),
    openedByName: actorLabel(count.opened_by, count.tenant_id),
    completedByName: actorLabel(count.completed_by, count.tenant_id),
    postedByName: actorLabel(count.posted_by, count.tenant_id),
    cancelledByName: actorLabel(count.cancelled_by, count.tenant_id),
    cancelReason: count.cancel_reason,
    createdAt: count.createdAt.toISOString(),
    lineCount: progress?.lineCount ?? count.lines.length,
    countedLineCount:
      progress?.countedLineCount ??
      count.lines.filter((line) => line.counted_qty !== null).length,
    lines: [...count.lines]
      .sort((left, right) =>
        compareCountLineOrder(
          {
            id: left.id,
            binCode: left.location.code,
            sku: left.catalog_item.sku,
          },
          {
            id: right.id,
            binCode: right.location.code,
            sku: right.catalog_item.sku,
          },
        ),
      )
      .map((line) =>
        serializeLine(
          line,
          hideExpected,
          states?.get(line.id),
          costs,
          stagingContext?.get(
            stagingLineKey(line.catalog_item_id, line.location_id),
          ),
          count.tenant_id,
        ),
      ),
  };
}
