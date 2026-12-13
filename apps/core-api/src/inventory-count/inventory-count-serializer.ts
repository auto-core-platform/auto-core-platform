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
import { compareCountLineOrder } from './inventory-count-line-order.js';
import type { CountLineState } from './inventory-count-posting.service.js';
import { isCountImplausible } from './inventory-count-plausibility.js';

const ACTOR_SELECT = {
  select: { firstName: true, lastName: true, email: true },
} as const;

/** AUT-2122: who created, opened, completed, posted and cancelled a count. */
export const INVENTORY_COUNT_ACTOR_INCLUDE = {
  created_by: ACTOR_SELECT,
  opened_by: ACTOR_SELECT,
  completed_by: ACTOR_SELECT,
  posted_by: ACTOR_SELECT,
  cancelled_by: ACTOR_SELECT,
  root_location: { select: { code: true } },
} satisfies Prisma.InventoryCountInclude;

export const INVENTORY_COUNT_INCLUDE = {
  ...INVENTORY_COUNT_ACTOR_INCLUDE,
  lines: {
    include: {
      catalog_item: { select: { sku: true, name: true } },
      location: { select: { code: true } },
      entries: {
        orderBy: [{ counted_at: 'asc' }, { createdAt: 'asc' }],
        include: {
          counted_by: {
            select: { firstName: true, lastName: true, email: true },
          },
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

function userLabel(user: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}): string {
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  return name || user.email;
}

function actorLabel(
  user: Parameters<typeof userLabel>[0] | null,
): string | null {
  return user ? userLabel(user) : null;
}

function serializeEntry(
  entry: LineRow['entries'][number],
): InventoryCountEntryResponseDto {
  return {
    id: entry.id,
    quantity: entry.quantity.toString(),
    countedAt: entry.counted_at.toISOString(),
    countedByUserId: entry.counted_by_user_id,
    countedByUserName: entry.counted_by ? userLabel(entry.counted_by) : null,
    installationId: entry.installation_id,
    ledgerSeqAtCount: entry.ledger_seq_at_count.toString(),
  };
}

function serializeLine(
  line: LineRow,
  hideExpected: boolean,
  state: CountLineState | undefined,
  costs: LineCostByKey | undefined,
): InventoryCountLineResponseDto {
  const cost = costs?.get(lineCostKey(line.catalog_item_id, line.location_id));
  return {
    id: line.id,
    catalogItemId: line.catalog_item_id,
    sku: line.catalog_item.sku,
    itemName: line.catalog_item.name,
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
    onHandAtCount: state?.onHandAtCount.toString() ?? null,
    bookingDifference: state?.difference.toString() ?? null,
    entries: line.entries.map(serializeEntry),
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
    cancelledAt: count.cancelled_at?.toISOString() ?? null,
    createdByName: actorLabel(count.created_by),
    openedByName: actorLabel(count.opened_by),
    completedByName: actorLabel(count.completed_by),
    postedByName: actorLabel(count.posted_by),
    cancelledByName: actorLabel(count.cancelled_by),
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
        serializeLine(line, hideExpected, states?.get(line.id), costs),
      ),
  };
}
