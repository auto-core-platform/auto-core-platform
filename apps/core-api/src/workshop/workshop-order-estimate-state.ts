import { WorkshopEstimateStatus } from '@prisma/client';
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
  overruns: { select: { is_open: true } },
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
  overruns: Array<{ is_open: boolean }>;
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
      return version.overruns.some((overrun) => overrun.is_open)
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

/** Where of one state on the newest estimate version; mirrors {@link deriveEstimateState}. */
function versionWhereForState(
  state: WorkshopOrderEstimateState,
  now: Date,
): Prisma.WorkshopEstimateVersionWhereInput {
  switch (state) {
    case 'DRAFT':
      return { status: WorkshopEstimateStatus.DRAFT };
    case 'PENDING':
      return {
        status: WorkshopEstimateStatus.SENT,
        OR: [{ valid_until: null }, { valid_until: { gte: now } }],
      };
    case 'EXPIRED':
      return {
        OR: [
          { status: WorkshopEstimateStatus.EXPIRED },
          {
            status: WorkshopEstimateStatus.SENT,
            valid_until: { lt: now },
          },
        ],
      };
    case 'APPROVED':
      return {
        status: WorkshopEstimateStatus.APPROVED,
        overruns: { none: { is_open: true } },
      };
    case 'DEVIATES':
      return {
        status: WorkshopEstimateStatus.APPROVED,
        overruns: { some: { is_open: true } },
      };
    case 'DECLINED':
      return { status: WorkshopEstimateStatus.DECLINED };
  }
}

/**
 * Order filter for the `estimateStates` query: the newest estimate version (`is_latest`) of the order is in one of
 * the states. Runs inside the list query, so it needs no id list and no extra read.
 */
export function buildEstimateStatesWhere(
  scope: { tenantId: string; siteId: string },
  states: WorkshopOrderEstimateState[],
  now: Date = new Date(),
): Prisma.WorkshopOrderWhereInput {
  return {
    estimates: {
      some: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        versions: {
          some: {
            tenant_id: scope.tenantId,
            is_latest: true,
            OR: states.map((state) => versionWhereForState(state, now)),
          },
        },
      },
    },
  };
}
