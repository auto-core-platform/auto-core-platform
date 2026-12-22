import type { DashboardEntityType } from '../dashboard-realtime/dashboard-events.types.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import { toPrismaDelegateKey } from './prisma-delegate.js';
import { PrismaTransactionContext } from './prisma-transaction-context.js';

/**
 * Relation path from a realtime model to its `site_id` (ADR-0022 §5: operational events go to `site:{siteId}`).
 * Types without an entry stay tenant-level. Sockets join the room of every authorized site (AUT-2508), so a type
 * with a site path reaches exactly the users with a membership in that site.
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
  LOANER_VEHICLE: ['site_id'],
  LOANER_BOOKING: ['loaner_vehicle', 'site_id'],
  INVENTORY_STOCK: ['site_id'],
  STORAGE_LOCATION: ['site_id'],
  INVENTORY_COUNT: ['site_id'],
  BAY: ['site_id'],
  // A site event names the site itself: its id is the entityId and the siteId.
  SITE: ['id'],
  SIGNATURE_REQUEST: ['site_id'],
};

/**
 * Column that names the entity in an event when it is not the row id: an inventory event names the part
 * (`catalog_item_id`), so an open stock list reloads exactly that part. Numeric ids (RevenueGroup) become strings.
 */
const ENTITY_ID_FIELD: Partial<Record<DashboardEntityType, string>> = {
  INVENTORY_STOCK: 'catalog_item_id',
  // A note event names the customer whose detail reloads its notes (AUT-2675); never the note text.
  CUSTOMER_NOTE: 'customer_id',
};

/** Reads the id an event names for a row (or a write result); undefined for batch results such as `{ count }`. */
export function readEntityId(
  type: DashboardEntityType,
  row: unknown,
): string | undefined {
  if (!row || typeof row !== 'object') {
    return undefined;
  }
  const value = (row as Record<string, unknown>)[ENTITY_ID_FIELD[type] ?? 'id'];
  if (typeof value === 'number' && Number.isInteger(value)) {
    return String(value);
  }
  return typeof value === 'string' ? value : undefined;
}

const MECHANIC_UID = ['mechanic', 'user', 'firebaseUid'];
const EMPLOYEE_UID = ['employee', 'user', 'firebaseUid'];
const ORDER_MECHANIC_UID = ['workshop_order', ...MECHANIC_UID];
/** The task's own mechanic, else the order's (task.mechanic_id > order.mechanic_id). */
const TASK_MECHANIC_UIDS = [MECHANIC_UID, ORDER_MECHANIC_UID];

function under(prefix: string[], alternatives: string[][]): string[][] {
  return alternatives.map((path) => [...prefix, ...path]);
}

/**
 * Paths to the firebase uid of the TECH user an event is meant for (the assigned mechanic, the employee concerned).
 * Alternatives are tried in order; the first one that yields a uid wins. The gateway delivers to a TECH socket
 * only through this uid (`techRecipients`).
 */
export const REALTIME_RECIPIENT_PATHS: Partial<
  Record<DashboardEntityType, string[][]>
> = {
  WORKSHOP_ORDER: [MECHANIC_UID],
  WORKSHOP_TASK: TASK_MECHANIC_UIDS,
  WORKSHOP_TASK_LINE_ITEM: under(['workshop_task'], TASK_MECHANIC_UIDS),
  WORKSHOP_MEDIA: [ORDER_MECHANIC_UID],
  LABOR_ENTRY: [EMPLOYEE_UID],
  PARTS_RESERVATION: under(
    ['workshop_task_line_item', 'workshop_task'],
    TASK_MECHANIC_UIDS,
  ),
  ATTENDANCE_EVENT: [EMPLOYEE_UID],
  LEAVE_REQUEST: [EMPLOYEE_UID],
  EMPLOYEE_WORK_SCHEDULE: [EMPLOYEE_UID],
};

/** Status column reported by bulk events; read after the write because the pre-read shows the old value. */
const STATUS_FIELD: Partial<Record<DashboardEntityType, string>> = {
  PAYMENT: 'status',
  FISCAL_RECEIPT: 'state',
  // The decision of an online booking request (accepted or rejected) is the status its event reports.
  WORKSHOP_BOOKING_REQUEST: 'status',
};

export type RealtimeTarget = {
  id: string;
  siteId?: string;
  status?: string;
  /** Firebase uids of the TECH users the event is for. */
  recipients?: string[];
};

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
  const key = toPrismaDelegateKey(model);
  // Inside a `$allModels` handler the extension context is the model delegate; its `$parent` is the client.
  const parent =
    record.$parent && typeof record.$parent === 'object'
      ? (record.$parent as Record<string, unknown>)
      : undefined;
  return (parent?.[key] ?? record[key] ?? record[model]) as
    Delegate | undefined;
}

/**
 * The context to read through: the handler's own `this` when it exposes the model, else the client the extension was
 * applied to (`this` is not the client in every Prisma version; it may be the `$allModels` object).
 */
export function readContext(
  own: unknown,
  client: unknown,
  model: string,
): unknown {
  return delegateOf(own, model) ? own : client;
}

/**
 * Reads belong to the transaction that performs the write: the extension client runs outside it, so it would miss rows
 * written earlier in the same transaction and take a second pooled connection (see prisma-audit.extension.ts).
 */
export function getDelegate(ctx: unknown, model: string): Delegate | undefined {
  return (
    delegateOf(PrismaTransactionContext.getClient(), model) ??
    delegateOf(DryRunStorage.getTransactionClient(), model) ??
    delegateOf(ctx, model)
  );
}

type SelectTree = Record<string, unknown>;

/** Adds a relation path to a Prisma `select`, merging with the paths already in the tree. */
function addPath(tree: SelectTree, path: readonly string[]): void {
  let node = tree;
  path.forEach((key, index) => {
    if (index === path.length - 1) {
      node[key] = true;
      return;
    }
    const next = (node[key] as { select: SelectTree } | undefined) ?? {
      select: {},
    };
    node[key] = next;
    node = next.select;
  });
}

function selectFor(type: DashboardEntityType): SelectTree {
  const tree: SelectTree = { id: true };
  const idField = ENTITY_ID_FIELD[type];
  if (idField) {
    tree[idField] = true;
  }
  const sitePath = REALTIME_SITE_PATHS[type];
  if (sitePath) {
    addPath(tree, sitePath);
  }
  for (const path of REALTIME_RECIPIENT_PATHS[type] ?? []) {
    addPath(tree, path);
  }
  return tree;
}

function walk(row: unknown, path: readonly string[]): string | undefined {
  let current: unknown = row;
  for (const key of path) {
    if (!current || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === 'string' ? current : undefined;
}

/** Walks the site path of a row (or a result that includes the relations). */
export function readSiteId(
  type: DashboardEntityType,
  row: unknown,
): string | undefined {
  const path = REALTIME_SITE_PATHS[type];
  return path ? walk(row, path) : undefined;
}

/** The TECH recipient of a row: the first alternative path that yields a uid. */
export function readRecipients(
  type: DashboardEntityType,
  row: unknown,
): string[] | undefined {
  for (const path of REALTIME_RECIPIENT_PATHS[type] ?? []) {
    const uid = walk(row, path);
    if (uid) {
      return [uid];
    }
  }
  return undefined;
}

function rowToTarget(
  type: DashboardEntityType,
  row: unknown,
): RealtimeTarget | null {
  const id = readEntityId(type, row);
  if (!id) {
    return null;
  }
  const siteId = readSiteId(type, row);
  const recipients = readRecipients(type, row);
  return {
    id,
    ...(siteId ? { siteId } : {}),
    ...(recipients ? { recipients } : {}),
  };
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
    select: selectFor(type),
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

/** True when a write moves a row to another mechanic, so the recipient before and after it differ (AUT-3186). */
export function changesRecipient(args: unknown): boolean {
  const data = (args as { data?: unknown } | undefined)?.data;
  return (
    !!data &&
    typeof data === 'object' &&
    ('mechanic_id' in data || 'mechanic' in data)
  );
}

/**
 * A reassignment is news for both mechanics: the previous one drops the work, the new one gets it. Both only ever see
 * their own task (AUT-2508); the event carries ids only.
 */
export function mergeRecipients(
  ...lists: (string[] | undefined)[]
): string[] | undefined {
  const merged = [...new Set(lists.flatMap((list) => list ?? []))];
  return merged.length > 0 ? merged : undefined;
}

/** Reads the recipients of the rows again after the write and adds them to the ones read before it. */
export async function addRecipientsAfterWrite(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  targets: RealtimeTarget[],
): Promise<RealtimeTarget[]> {
  const delegate = getDelegate(ctx, model);
  if (targets.length === 0 || typeof delegate?.findMany !== 'function') {
    return targets;
  }
  const rows = await delegate.findMany({
    where: { id: { in: targets.map((target) => target.id) } },
    select: selectFor(type),
  });
  const after = new Map(
    rows.map((row) => [readEntityId(type, row), readRecipients(type, row)]),
  );
  return targets.map((target) => {
    const recipients = mergeRecipients(target.recipients, after.get(target.id));
    return recipients ? { ...target, recipients } : target;
  });
}

/**
 * True when the routing of a single write cannot be read from its result: the type has a recipient, or its site sits
 * behind a relation the result did not load.
 */
export function needsRoutingLookup(
  type: DashboardEntityType,
  result?: unknown,
): boolean {
  if (REALTIME_RECIPIENT_PATHS[type]) {
    return true;
  }
  return (
    (REALTIME_SITE_PATHS[type]?.length ?? 0) > 1 && !readSiteId(type, result)
  );
}

/** Looks up the site and the TECH recipient of one row, in one select. */
export async function lookupRouting(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  id: string,
): Promise<Pick<RealtimeTarget, 'siteId' | 'recipients'>> {
  const delegate = getDelegate(ctx, model);
  if (typeof delegate?.findFirst !== 'function') {
    return {};
  }
  const row = await delegate.findFirst({
    where: { id },
    select: selectFor(type),
  });
  const siteId = readSiteId(type, row);
  const recipients = readRecipients(type, row);
  return {
    ...(siteId ? { siteId } : {}),
    ...(recipients ? { recipients } : {}),
  };
}
