import type { DashboardEntityType } from '../dashboard-realtime/dashboard-events.types.js';
import { toPrismaDelegateKey } from './prisma-delegate.js';

/**
 * Relation path from a realtime model to its `site_id` (ADR-0022 §5: operational events go to
 * `site:{siteId}`). Types without an entry are tenant-level and keep the tenant room.
 */
export const REALTIME_SITE_PATHS: Partial<
  Record<DashboardEntityType, readonly string[]>
> = {
  WORKSHOP_ORDER: ['site_id'],
  WORKSHOP_TASK: ['workshop_order', 'site_id'],
  WORKSHOP_TASK_LINE_ITEM: ['workshop_task', 'workshop_order', 'site_id'],
  WORKSHOP_MEDIA: ['workshop_order', 'site_id'],
  LABOR_ENTRY: ['workshop_task', 'workshop_order', 'site_id'],
  PARTS_RESERVATION: [
    'workshop_task_line_item',
    'workshop_task',
    'workshop_order',
    'site_id',
  ],
  WORKSHOP_BOOKING_REQUEST: ['site_id'],
  VEHICLE: ['site_id'],
  VEHICLE_PURCHASE: ['site_id'],
  VEHICLE_SALE: ['site_id'],
  SALES_ORDER: ['site_id'],
  PURCHASE_ORDER: ['site_id'],
  INVOICE: ['site_id'],
  CREDIT_NOTE: ['site_id'],
  PAYMENT: ['site_id'],
  FISCAL_RECEIPT: ['payment', 'site_id'],
  TYRE_SET: ['site_id'],
  EMPLOYEE_WORK_SCHEDULE: ['site_id'],
};

export type RealtimeTarget = { id: string; siteId?: string };

type Delegate = {
  findMany?: (args: unknown) => Promise<unknown[]>;
  findFirst?: (args: unknown) => Promise<unknown>;
};

function getDelegate(ctx: unknown, model: string): Delegate | undefined {
  if (!ctx || typeof ctx !== 'object') {
    return undefined;
  }
  const record = ctx as Record<string, unknown>;
  return (record[toPrismaDelegateKey(model)] ?? record[model]) as
    Delegate | undefined;
}

function buildSelect(path: readonly string[]): Record<string, unknown> {
  const [head, ...rest] = path;
  if (rest.length === 0) {
    return { [head]: true };
  }
  return { [head]: { select: buildSelect(rest) } };
}

function selectFor(type: DashboardEntityType): Record<string, unknown> {
  const path = REALTIME_SITE_PATHS[type];
  return { id: true, ...(path ? buildSelect(path) : {}) };
}

/** Walks the site path of a row (or a result that includes the relations). */
export function readSiteId(
  type: DashboardEntityType,
  row: unknown,
): string | undefined {
  const path = REALTIME_SITE_PATHS[type];
  if (!path) {
    return undefined;
  }
  let current: unknown = row;
  for (const key of path) {
    if (!current || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === 'string' ? current : undefined;
}

function rowToTarget(
  type: DashboardEntityType,
  row: unknown,
): RealtimeTarget | null {
  const id = (row as { id?: unknown } | null)?.id;
  if (typeof id !== 'string') {
    return null;
  }
  const siteId = readSiteId(type, row);
  return siteId ? { id, siteId } : { id };
}

/**
 * Reads the ids (and sites) a `where` matches. Must run BEFORE the write: after `deleteMany` the rows are
 * gone and after `updateMany` the `where` may no longer match. Returns undefined when the delegate cannot read.
 */
export async function preReadTargets(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  where: unknown,
): Promise<RealtimeTarget[] | undefined> {
  const delegate = getDelegate(ctx, model);
  if (typeof delegate?.findMany !== 'function') {
    return undefined;
  }
  const rows = await delegate.findMany({ where, select: selectFor(type) });
  return rows
    .map((row) => rowToTarget(type, row))
    .filter((target): target is RealtimeTarget => target !== null);
}

/** Looks up the site of one row, for results that did not load the relation path. */
export async function lookupSiteId(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  id: string,
): Promise<string | undefined> {
  if (!REALTIME_SITE_PATHS[type]) {
    return undefined;
  }
  const delegate = getDelegate(ctx, model);
  if (typeof delegate?.findFirst !== 'function') {
    return undefined;
  }
  const row = await delegate.findFirst({
    where: { id },
    select: selectFor(type),
  });
  return readSiteId(type, row);
}
