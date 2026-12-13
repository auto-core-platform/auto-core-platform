import type { Prisma } from '@prisma/client';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  type CursorSortConfig,
  type KeysetSortDirection,
} from '../../common/list-cursor/index.js';
import type { FollowUpStandFilter } from '../../follow-up/follow-up.status.js';
import { gewaehrleistungDueWhere } from './gewaehrleistung-due.select.js';
import {
  resolveGewaehrleistungDueWindow,
  type GewaehrleistungDueRange,
  viennaIsoDay,
} from './gewaehrleistung-status.js';

export const GEWAEHRLEISTUNG_DUE_CURSOR_ENDPOINT =
  LIST_CURSOR_ENDPOINT.gewaehrleistungDue;

/** Block size of the infinite list; the ceiling is the global list ceiling. */
const GEWAEHRLEISTUNG_DUE_CURSOR_DEFAULT_LIMIT = 50;

/**
 * Cursor-capable sorts (ADR-0035 §3): the one scalar, never-null column of the row the unpaged list already orders
 * by (`gewaehrleistung_ends_on ASC, id ASC`, soonest end first). It is a calendar date (`@db.Date`), carried in the
 * cursor as UTC ISO and unaffected by the runtime time zone.
 */
const GEWAEHRLEISTUNG_DUE_CURSOR_SORTS: Record<
  'gewaehrleistung_ends_on',
  CursorSortConfig
> = {
  gewaehrleistung_ends_on: {
    prismaField: 'gewaehrleistung_ends_on',
    valueKind: 'date',
    nullable: false,
  },
};

export type GewaehrleistungDueCursorQuery = GewaehrleistungDueRange & {
  followUpStand?: FollowUpStandFilter;
  siteId?: string;
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: string;
  cursor?: string;
  page?: number;
  pageSize?: number;
};

/** Offset paging parameters never mix into a cursor chain (400 `LIST_CURSOR_PARAM_FORBIDDEN`). */
export function assertNoGewaehrleistungDueOffsetParams(
  query: Pick<GewaehrleistungDueCursorQuery, 'page' | 'pageSize'>,
): void {
  for (const param of ['page', 'pageSize'] as const) {
    if (query[param] !== undefined) {
      throw listCursorParamForbiddenException(param);
    }
  }
}

/** Soonest end first: `gewaehrleistung_ends_on ASC, id ASC`, the order of the unpaged list. */
export function resolveGewaehrleistungDueCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const field = sortField ?? 'gewaehrleistung_ends_on';
  if (!Object.hasOwn(GEWAEHRLEISTUNG_DUE_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field,
    direction: sortDirection ?? 'asc',
    config:
      GEWAEHRLEISTUNG_DUE_CURSOR_SORTS[field as 'gewaehrleistung_ends_on'],
  };
}

export function resolveGewaehrleistungDueCursorLimit(limit?: string): number {
  const parsed = Number.parseInt(limit ?? '', 10);
  const requested = Number.isFinite(parsed)
    ? parsed
    : GEWAEHRLEISTUNG_DUE_CURSOR_DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), GLOBAL_LIST_LIMIT_MAX);
}

/**
 * Exactly the filter the resolver applies; a changed window resets the cursor chain. The window start is the
 * Vienna day, so the hash binds the window length, never a timestamp.
 */
export function gewaehrleistungDueFilterContext(
  query: GewaehrleistungDueRange & { followUpStand?: FollowUpStandFilter },
  siteIds: readonly string[],
) {
  // Undefined keys stay out so open cursor chains of the upcoming windows keep their hash.
  const range =
    query.expiredWithinDays === undefined
      ? { endsWithinDays: query.endsWithinDays }
      : { expiredWithinDays: query.expiredWithinDays };
  // The cursor binds the resolved sites, so a changed site filter (or lost site access) resets the chain.
  return {
    ...range,
    followUpStand: query.followUpStand ?? 'ALL',
    siteIds: [...siteIds].sort(),
  };
}

/** Same visibility as the unpaged list: tenant, chosen sites, consumer sales inside the window. */
export function buildGewaehrleistungDueCursorWhere(
  tenantId: string,
  siteIds: readonly string[],
  range: GewaehrleistungDueRange,
  now: Date = new Date(),
  followUpStand?: FollowUpStandFilter,
): Prisma.VehicleSaleWhereInput {
  return gewaehrleistungDueWhere(
    tenantId,
    siteIds,
    resolveGewaehrleistungDueWindow(viennaIsoDay(now), range),
    followUpStand,
  );
}
