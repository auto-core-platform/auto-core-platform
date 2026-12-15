import type { DashboardEntityType } from '../dashboard-realtime/dashboard-events.types.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import { toPrismaDelegateKey } from './prisma-delegate.js';
import { PrismaTransactionContext } from './prisma-transaction-context.js';

/**
 * Relation path from a realtime model to its `site_id` (ADR-0022 §5: operational events go to `site:{siteId}`).
 * Types without an entry stay tenant-level. A socket joins only its active site room, so a type may only be added
 * here once the gateway also joins every authorized site room; otherwise multi-site and no-active-site users
 * stop receiving its events (follow-up to AUT-2508).
 */
export const REALTIME_SITE_PATHS: Partial<
  Record<DashboardEntityType, readonly string[]>
> = {
  PAYMENT: ['site_id'],
  FISCAL_RECEIPT: ['payment', 'site_id'],
  TYRE_SET: ['site_id'],
};

/** Status column reported by bulk events; read after the write because the pre-read shows the old value. */
const STATUS_FIELD: Partial<Record<DashboardEntityType, string>> = {
  PAYMENT: 'status',
  FISCAL_RECEIPT: 'state',
};

export type RealtimeTarget = { id: string; siteId?: string; status?: string };

/** Bulk writes above this many rows emit one summary event per site instead of one event per row. */
export const BULK_EVENT_CAP = 200;

type Delegate = {
  findMany?: (args: unknown) => Promise<unknown[]>;
  findFirst?: (args: unknown) => Promise<unknown>;
};

function delegateOf(client: unknown, model: string): Delegate | undefined {
  if (!client || typeof client !== 'object') {
    return undefined;
  }
  const record = client as Record<string, unknown>;
  return (record[toPrismaDelegateKey(model)] ?? record[model]) as
    Delegate | undefined;
}

/**
 * Reads belong to the transaction that performs the write: the extension client runs outside it, so it would miss rows
 * written earlier in the same transaction and take a second pooled connection (see prisma-audit.extension.ts).
 */
function getDelegate(ctx: unknown, model: string): Delegate | undefined {
  return (
    delegateOf(PrismaTransactionContext.getClient(), model) ??
    delegateOf(DryRunStorage.getTransactionClient(), model) ??
    delegateOf(ctx, model)
  );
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

export type PreReadResult = {
  /** Matched rows, at most BULK_EVENT_CAP + 1. */
  targets: RealtimeTarget[];
  /** Sites of ALL matched rows, only set when the cap was exceeded (undefined key = tenant level). */
  overflowSites?: (string | undefined)[];
};

async function readOverflowSites(
  delegate: Delegate & { groupBy?: (args: unknown) => Promise<unknown[]> },
  type: DashboardEntityType,
  where: unknown,
): Promise<(string | undefined)[]> {
  const path = REALTIME_SITE_PATHS[type];
  if (!path) {
    return [undefined];
  }
  if (path.length === 1 && typeof delegate.groupBy === 'function') {
    const groups = await delegate.groupBy({ by: [path[0]], where });
    return groups.map((group) => readSiteId(type, group));
  }
  const rows = (await delegate.findMany?.({
    where,
    select: buildSelect(path),
  })) as unknown[];
  return [...new Set(rows.map((row) => readSiteId(type, row)))];
}

/**
 * Reads the ids (and sites) a `where` matches. Must run BEFORE the write: after `deleteMany` the rows are gone and
 * after `updateMany` the `where` may no longer match. The read is capped; above the cap only the distinct sites are
 * read. Returns undefined when the delegate cannot read.
 */
export async function preReadTargets(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  where: unknown,
): Promise<PreReadResult | undefined> {
  const delegate = getDelegate(ctx, model);
  if (typeof delegate?.findMany !== 'function') {
    return undefined;
  }
  const rows = await delegate.findMany({
    where,
    select: selectFor(type),
    take: BULK_EVENT_CAP + 1,
  });
  const targets = rows
    .map((row) => rowToTarget(type, row))
    .filter((target): target is RealtimeTarget => target !== null);
  if (targets.length <= BULK_EVENT_CAP) {
    return { targets };
  }
  return {
    targets,
    overflowSites: await readOverflowSites(delegate, type, where),
  };
}

/** Adds the post-write status to the targets of types that report one (PAYMENT, FISCAL_RECEIPT). */
export async function attachStatuses(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  targets: RealtimeTarget[],
): Promise<RealtimeTarget[]> {
  const field = STATUS_FIELD[type];
  const delegate = getDelegate(ctx, model);
  if (
    !field ||
    targets.length === 0 ||
    typeof delegate?.findMany !== 'function'
  ) {
    return targets;
  }
  const rows = (await delegate.findMany({
    where: { id: { in: targets.map((target) => target.id) } },
    select: { id: true, [field]: true },
  })) as Record<string, unknown>[];
  const byId = new Map(rows.map((row) => [row.id, row[field]]));
  return targets.map((target) => {
    const status = byId.get(target.id);
    return typeof status === 'string' ? { ...target, status } : target;
  });
}

/** True when a single-row write must look its site up: the result cannot carry a nested relation path. */
export function needsSiteLookup(type: DashboardEntityType): boolean {
  return (REALTIME_SITE_PATHS[type]?.length ?? 0) > 1;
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
