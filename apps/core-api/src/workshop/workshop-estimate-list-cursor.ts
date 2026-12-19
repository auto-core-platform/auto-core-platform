import type { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import {
  GLOBAL_LIST_LIMIT_MAX,
  LIST_CURSOR_ENDPOINT,
  listCursorParamForbiddenException,
  listCursorSortUnsupportedException,
  parseListLimit,
  type KeysetSortDirection,
} from '../common/list-cursor/index.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import { buildSiteEstimateVersionsPageWhere } from './workshop-estimate-version-site-list.read.support.js';

export const WORKSHOP_ESTIMATE_CURSOR_ENDPOINT =
  LIST_CURSOR_ENDPOINT.workshopEstimates;

/** Block size of the infinite list; the ceiling is the global list ceiling. */
const WORKSHOP_ESTIMATE_CURSOR_DEFAULT_LIMIT = 50;

/**
 * Cursor-capable estimate sorts (ADR-0035 §3). Only the scalar sorts `created_at` (default) and `sent_at` are cursor-backed; relation (`estimate_number`, `order_number`,
 * `customer_name`, `vehicle_plate`) and computed (`status`) sorts stay on the legacy Load more flow.
 */
const WORKSHOP_ESTIMATE_CURSOR_SORTS = {
  created_at: { prismaField: 'createdAt', valueKind: 'date', nullable: false },
  sent_at: { prismaField: 'sent_at', valueKind: 'date', nullable: true },
} as const;

export type WorkshopEstimateCursorQuery = {
  search?: string;
  customerId?: string;
  orderId?: string;
  status?: WorkshopEstimateStatus[];
  sentFrom?: string;
  sentTo?: string;
  deviating?: boolean;
  /** Resolved from `deviating` by the service, see `findDeviatingVersionIds`. */
  deviatingVersionIds?: string[];
  sortField?: string;
  sortDirection?: KeysetSortDirection;
  limit?: string;
  cursor?: string;
  page?: string;
  pageSize?: number;
};

/** Offset / legacy Load more page parameters never mix into a cursor chain (400 `LIST_CURSOR_PARAM_FORBIDDEN`). */
export function assertNoOffsetParams(query: WorkshopEstimateCursorQuery): void {
  for (const param of ['page', 'pageSize'] as const) {
    if (query[param] !== undefined) {
      throw listCursorParamForbiddenException(param);
    }
  }
}

/** Newest first: `createdAt DESC, id DESC` (drafts have no sent date, so they sort with the rest) unless the client picks a direction. */
export function resolveWorkshopEstimateCursorSort(
  sortField?: string,
  sortDirection?: KeysetSortDirection,
) {
  const field = sortField ?? 'created_at';
  if (!Object.hasOwn(WORKSHOP_ESTIMATE_CURSOR_SORTS, field)) {
    throw listCursorSortUnsupportedException();
  }
  return {
    field,
    direction: sortDirection ?? 'desc',
    config:
      WORKSHOP_ESTIMATE_CURSOR_SORTS[
        field as keyof typeof WORKSHOP_ESTIMATE_CURSOR_SORTS
      ],
  };
}

/** No `limit` gives the default; a value that is not a whole number from 1 to the ceiling is 400 `LIST_LIMIT_INVALID` (AUT-2538). */
export function resolveWorkshopEstimateCursorLimit(limit?: string): number {
  return parseListLimit(limit, {
    defaultLimit: WORKSHOP_ESTIMATE_CURSOR_DEFAULT_LIMIT,
    max: GLOBAL_LIST_LIMIT_MAX,
  });
}

/** Exactly the filters the resolver applies; any change resets the cursor chain. */
export function workshopEstimateListFilterContext(
  query: WorkshopEstimateCursorQuery,
) {
  return {
    search: query.search?.trim() ?? '',
    customerId: query.customerId ?? '',
    orderId: query.orderId ?? '',
    status: [...(query.status ?? [])].sort().join(','),
    sentFrom: query.sentFrom ?? '',
    sentTo: query.sentTo ?? '',
    deviating: query.deviating === true,
  };
}

function buildEstimateSearchWhere(
  tenantId: string,
  search: string,
): Prisma.WorkshopEstimateVersionWhereInput {
  const words = search.split(/\s+/).filter(Boolean);
  return {
    OR: [
      {
        estimate: {
          estimate_number: { contains: search, mode: 'insensitive' },
        },
      },
      {
        estimate: {
          workshop_order: {
            order_number: { contains: search, mode: 'insensitive' },
          },
        },
      },
      {
        estimate: {
          workshop_order: {
            vehicle: { plate: { contains: search, mode: 'insensitive' } },
          },
        },
      },
      {
        estimate: {
          workshop_order: {
            customer: {
              is: {
                tenant_id: tenantId,
                AND: words.map((word) => ({
                  OR: [
                    {
                      company_name: { contains: word, mode: 'insensitive' },
                    },
                    {
                      first_name: { contains: word, mode: 'insensitive' },
                    },
                    {
                      last_name: { contains: word, mode: 'insensitive' },
                    },
                  ],
                })),
              },
            },
          },
        },
      },
    ],
  };
}

export function buildWorkshopEstimateCursorWhere(
  scope: EstimateScope,
  query: Pick<
    WorkshopEstimateCursorQuery,
    | 'search'
    | 'customerId'
    | 'orderId'
    | 'status'
    | 'sentFrom'
    | 'sentTo'
    | 'deviatingVersionIds'
  >,
  timeZone: string,
  now: Date = new Date(),
): Prisma.WorkshopEstimateVersionWhereInput {
  const baseWhere = buildSiteEstimateVersionsPageWhere(
    scope,
    {
      customerId: query.customerId,
      orderId: query.orderId,
      status: query.status,
      sentFrom: query.sentFrom,
      sentTo: query.sentTo,
      deviatingVersionIds: query.deviatingVersionIds,
      excludeSuperseded: true,
      pageSize: WORKSHOP_ESTIMATE_CURSOR_DEFAULT_LIMIT,
      timeZone,
    },
    undefined,
    now,
  );
  const search = query.search?.trim();
  if (!search) {
    return baseWhere;
  }
  return {
    AND: [baseWhere, buildEstimateSearchWhere(scope.tenantId, search)],
  };
}
