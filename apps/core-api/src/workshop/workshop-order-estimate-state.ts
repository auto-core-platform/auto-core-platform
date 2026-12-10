import {
  EstimateCustomerReaction,
  WorkshopEstimateStatus,
} from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { effectiveEstimateStatus } from './workshop-estimate-version-expiry.js';

/** KVA-Stand of an order, taken from the newest estimate version (AUT-1927). */
export const WORKSHOP_ORDER_ESTIMATE_STATES = [
  'DRAFT',
  'PENDING',
  'APPROVED',
  'DECLINED',
  'EXPIRED',
  'DEVIATES',
] as const;

export type WorkshopOrderEstimateState =
  (typeof WORKSHOP_ORDER_ESTIMATE_STATES)[number];

/** Newest version of the estimate with just what the state needs. */
export const LATEST_ESTIMATE_VERSION_SELECT = {
  status: true,
  valid_until: true,
  overruns: { select: { customer_reaction: true } },
} as const satisfies Prisma.WorkshopEstimateVersionSelect;

/** Include for an order read: one estimate, its newest version only (same query, no N+1). */
export const ORDER_ESTIMATE_STATE_INCLUDE = {
  estimates: {
    select: {
      versions: {
        orderBy: { version: 'desc' },
        take: 1,
        select: LATEST_ESTIMATE_VERSION_SELECT,
      },
    },
  },
} as const satisfies Prisma.WorkshopOrderInclude;

export type EstimateStateVersion = {
  status: WorkshopEstimateStatus;
  valid_until: Date | null;
  overruns: Array<{ customer_reaction: EstimateCustomerReaction | null }>;
};

export function isWorkshopOrderEstimateState(
  value: string,
): value is WorkshopOrderEstimateState {
  return (WORKSHOP_ORDER_ESTIMATE_STATES as readonly string[]).includes(value);
}

/** `null` when the order has no estimate (or a version that is superseded only). */
export function deriveEstimateState(
  version: EstimateStateVersion | undefined,
  now: Date = new Date(),
): WorkshopOrderEstimateState | null {
  if (!version) return null;
  const status = effectiveEstimateStatus(version, now);
  switch (status) {
    case WorkshopEstimateStatus.DRAFT:
      return 'DRAFT';
    case WorkshopEstimateStatus.SENT:
      return 'PENDING';
    case WorkshopEstimateStatus.APPROVED:
      return version.overruns.some(
        (overrun) =>
          overrun.customer_reaction !== EstimateCustomerReaction.AGREED,
      )
        ? 'DEVIATES'
        : 'APPROVED';
    case WorkshopEstimateStatus.DECLINED:
      return 'DECLINED';
    case WorkshopEstimateStatus.EXPIRED:
      return 'EXPIRED';
    default:
      return null;
  }
}

type OrderWithEstimateState = {
  estimates?: Array<{ versions: EstimateStateVersion[] }>;
};

export function orderEstimateState(
  order: OrderWithEstimateState,
  now?: Date,
): WorkshopOrderEstimateState | null {
  return deriveEstimateState(order.estimates?.[0]?.versions[0], now);
}

/** Comma-separated states of the `estimateStates` query; `undefined` when the filter is off. */
export function parseEstimateStates(
  value: string | undefined,
): WorkshopOrderEstimateState[] | undefined {
  if (!value) return undefined;
  return value.split(',').filter(isWorkshopOrderEstimateState);
}

/** Matches a comma-separated list of known states (400 on anything else). */
export const ESTIMATE_STATES_PATTERN = new RegExp(
  `^(${WORKSHOP_ORDER_ESTIMATE_STATES.join('|')})(,(${WORKSHOP_ORDER_ESTIMATE_STATES.join('|')}))*$`,
);

/** Cheap DB pre-filter: the newest version can only have the state if some version has one of these statuses. */
const PREFILTER_STATUSES: Record<
  WorkshopOrderEstimateState,
  WorkshopEstimateStatus[]
> = {
  DRAFT: [WorkshopEstimateStatus.DRAFT],
  PENDING: [WorkshopEstimateStatus.SENT],
  APPROVED: [WorkshopEstimateStatus.APPROVED],
  DEVIATES: [WorkshopEstimateStatus.APPROVED],
  DECLINED: [WorkshopEstimateStatus.DECLINED],
  EXPIRED: [WorkshopEstimateStatus.SENT, WorkshopEstimateStatus.EXPIRED],
};

/**
 * Order ids of the site whose newest estimate version is in one of `states`. Prisma cannot filter on "the newest
 * version", so the candidates are narrowed in the database and the newest version is checked here.
 */
export async function findOrderIdsByEstimateStates(
  db: {
    workshopEstimate: Pick<
      Prisma.TransactionClient['workshopEstimate'],
      'findMany'
    >;
  },
  scope: { tenantId: string; siteId: string },
  states: WorkshopOrderEstimateState[],
  now: Date = new Date(),
): Promise<string[]> {
  const estimates = await db.workshopEstimate.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      versions: {
        some: { status: { in: states.flatMap((s) => PREFILTER_STATUSES[s]) } },
      },
    },
    select: {
      workshop_order_id: true,
      versions: {
        orderBy: { version: 'desc' },
        take: 1,
        select: LATEST_ESTIMATE_VERSION_SELECT,
      },
    },
  });
  return estimates
    .filter((estimate) => {
      const state = deriveEstimateState(estimate.versions[0], now);
      return state !== null && states.includes(state);
    })
    .map((estimate) => estimate.workshop_order_id);
}
