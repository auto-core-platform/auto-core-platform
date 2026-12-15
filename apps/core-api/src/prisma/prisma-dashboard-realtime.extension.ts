import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma } from '@prisma/client';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type {
  DashboardEntityAction,
  DashboardEntityType,
} from '../dashboard-realtime/dashboard-events.types.js';
import { DashboardRealtimeSiteStorage } from '../dashboard-realtime/dashboard-realtime-site.storage.js';
import { DashboardRealtimeDeferStorage } from '../dashboard-realtime/dashboard-realtime-defer.storage.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import {
  extractEntityId,
  operationToAction,
} from './prisma-dashboard-realtime.mapper.js';
import {
  recordDryRunChange,
  recordDryRunCreates,
} from './prisma-dashboard-realtime.dry-run.js';
import { PrismaTransactionContext } from './prisma-transaction-context.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import { upsertTargetExists } from './prisma-dashboard-realtime.upsert.js';

const pendingDashboardRealtimeEmits = new AsyncLocalStorage<
  Map<string, () => void>
>();

export async function runWithDeferredDashboardRealtimeEmits<T>(
  work: () => Promise<T>,
): Promise<T> {
  const parentPending = pendingDashboardRealtimeEmits.getStore();
  if (parentPending) {
    return work();
  }
  const pending = new Map<string, () => void>();
  return pendingDashboardRealtimeEmits.run(pending, async () => {
    try {
      const result = await work();
      if (SideEffectGuard.isDryRun()) {
        pending.clear();
        return result;
      }
      const callbacks = [...pending.values()];
      pending.clear();
      for (const emit of callbacks) {
        emit();
      }
      return result;
    } catch (error) {
      pending.clear();
      throw error;
    }
  });
}

const SUPPORTED_ENTITY_TYPES: Record<DashboardEntityType, true> = {
  PURCHASE_ORDER: true,
  PURCHASE_INVOICE: true,
  WORKSHOP_ORDER: true,
  WORKSHOP_TASK: true,
  WORKSHOP_TASK_LINE_ITEM: true,
  WORKSHOP_MEDIA: true,
  LABOR_ENTRY: true,
  SALES_ORDER: true,
  CATALOG_ITEM: true,
  CUSTOMER: true,
  VENDOR: true,
  VEHICLE: true,
  VEHICLE_PURCHASE: true,
  VEHICLE_SALE: true,
  ATTENDANCE_EVENT: true,
  LEAVE_REQUEST: true,
  EMPLOYEE_WORK_SCHEDULE: true,
  PARTS_RESERVATION: true,
  PARTS_REQUISITION: true,
  INVOICE: true,
  CREDIT_NOTE: true,
  PAYMENT: true,
  FISCAL_RECEIPT: true,
  SAVED_VIEW: true,
  TYRE_SET: true,
  WORKSHOP_BOOKING_REQUEST: true,
  ESTIMATE: true,
};

function modelNameToEntityType(modelName: string): DashboardEntityType | null {
  const transformed = modelName
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toUpperCase() as DashboardEntityType;

  return transformed in SUPPORTED_ENTITY_TYPES ? transformed : null;
}

function getTenantIdFromContext(): string | undefined {
  return TenantContextStorage.getUser()?.tenantId;
}

type RealtimeEmitter = Pick<DashboardRealtimeService, 'emitEntityUpdated'>;

export function emitRealtimeForOperation(
  dashboardRealtime: RealtimeEmitter,
  model: string,
  operation: string,
  result: unknown,
  actionOverride?: DashboardEntityAction,
  siteHint?: string,
) {
  const action = actionOverride ?? operationToAction(operation);
  if (DashboardRealtimeDeferStorage.isDeferred()) {
    return;
  }
  if (SideEffectGuard.isDryRun()) {
    recordDryRunChange(model, result, action);
    return;
  }

  const type = modelNameToEntityType(model);
  const tenantId = getTenantIdFromContext();
  if (!type || !action || !tenantId) {
    return;
  }

  const entityId = extractEntityId(result);
  if ((type === 'SAVED_VIEW' || type === 'TYRE_SET') && !entityId) {
    // updateMany/deleteMany return { count }; SavedViewsService emits the slim event with id + listPath.
    return;
  }
  const enriched = enrichRealtimePayload(
    type,
    result,
    { type, action, entityId },
    siteHint,
  );
  if (!enriched) {
    // Site-scoped workshop event without a resolvable site: TECH sockets must not get it via the tenant room.
    return;
  }
  const pending = pendingDashboardRealtimeEmits.getStore();
  if (pending) {
    const dedupeKey = `${tenantId}:${type}:${action}:${entityId ?? ''}:${siteHint ?? ''}`;
    pending.set(dedupeKey, () =>
      dashboardRealtime.emitEntityUpdated(tenantId, enriched),
    );
    return;
  }
  dashboardRealtime.emitEntityUpdated(tenantId, enriched);
}

function readStringField(obj: unknown, key: string): string | undefined {
  if (!obj || typeof obj !== 'object') {
    return undefined;
  }
  const value = (obj as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

type SiteLookupClient = {
  workshopOrder?: {
    findFirst: (args: unknown) => Promise<unknown>;
    findMany: (args: unknown) => Promise<unknown>;
  };
  workshopTask?: {
    findFirst: (args: unknown) => Promise<unknown>;
    findMany: (args: unknown) => Promise<unknown>;
  };
};

/** `where` value that is one id (`'x'`) or a list (`{ in: ['x', 'y'] }`); undefined for anything else. */
function readIdRefs(obj: unknown, key: string): string[] | undefined {
  const single = readStringField(obj, key);
  if (single) return [single];
  const value =
    obj && typeof obj === 'object'
      ? (obj as Record<string, unknown>)[key]
      : undefined;
  const list = (value as { in?: unknown } | null | undefined)?.in;
  if (!Array.isArray(list)) return undefined;
  const ids = list.filter((id): id is string => typeof id === 'string');
  return ids.length > 0 ? ids : undefined;
}

function readSiteIds(rows: unknown, pick: (row: unknown) => unknown): string[] {
  if (!Array.isArray(rows)) return [];
  const sites = rows
    .map((row) => pick(row))
    .filter((site): site is string => typeof site === 'string');
  return [...new Set(sites)];
}

/** False when the emit is deferred, a dry run or without tenant: no event is sent, so no lookup is needed. */
function canEmitNow(): boolean {
  return (
    !DashboardRealtimeDeferStorage.isDeferred() &&
    !SideEffectGuard.isDryRun() &&
    getTenantIdFromContext() !== undefined
  );
}

/**
 * The sites of the orders a task, line-item, media or labor-entry row belongs to (ADR-0022), so its event goes to
 * those site rooms and not to every socket of the tenant. Bulk writes (`updateMany`/`deleteMany`) return only a count,
 * so their reference comes from `args.where` (a single id or `{ in: [...] }`). Empty when no reference exists or the
 * lookup fails; the event then keeps the request scope, and without any site it is dropped (never sent tenant-wide).
 */
async function resolveOrderSiteIds(
  ctx: unknown,
  model: string,
  result: unknown,
  args?: unknown,
): Promise<string[]> {
  const type = modelNameToEntityType(model);
  if (!type || !REQUEST_SITE_SCOPED_TYPES.has(type)) return [];
  if (!canEmitNow()) return [];
  // Prefer the open transaction: an order created in the same uncommitted transaction is invisible to the pool.
  const parent =
    (PrismaTransactionContext.getClient() as SiteLookupClient | undefined) ??
    (DryRunStorage.getTransactionClient() as SiteLookupClient | undefined) ??
    (ctx as { $parent?: SiteLookupClient } | undefined)?.$parent;
  if (!parent) return [];
  const refs = readOrderRefs(type, result, args);
  try {
    return await lookupSiteIds(parent, refs);
  } catch {
    return [];
  }
}

type OrderRefs = { orderIds?: string[]; taskIds?: string[] };

/** Order or task ids of the row, from the result or (bulk writes) from `args.where`. */
function readOrderRefs(
  type: DashboardEntityType,
  result: unknown,
  args: unknown,
): OrderRefs {
  const where = (args as { where?: unknown } | undefined)?.where;
  const orderIds =
    readIdRefs(result, 'workshop_order_id') ??
    readIdRefs(where, 'workshop_order_id');
  if (orderIds) return { orderIds };
  const taskIds =
    readIdRefs(result, 'workshop_task_id') ??
    readIdRefs(where, 'workshop_task_id');
  if (taskIds || type !== 'WORKSHOP_TASK') return { taskIds };
  return { taskIds: readIdRefs(result, 'id') ?? readIdRefs(where, 'id') };
}

async function lookupSiteIds(
  client: SiteLookupClient,
  { orderIds, taskIds }: OrderRefs,
): Promise<string[]> {
  if (orderIds?.length === 1) {
    const order = await client.workshopOrder?.findFirst({
      where: { id: orderIds[0] },
      select: { site_id: true },
    });
    return readSiteIds([order], (o) => readStringField(o, 'site_id'));
  }
  if (orderIds) {
    const orders = await client.workshopOrder?.findMany({
      where: { id: { in: orderIds } },
      select: { site_id: true },
    });
    return readSiteIds(orders, (o) => readStringField(o, 'site_id'));
  }
  if (!taskIds) return [];
  const tasks = await client.workshopTask?.findMany({
    where: { id: { in: taskIds } },
    select: { workshop_order: { select: { site_id: true } } },
  });
  return readSiteIds(tasks, (t) =>
    readStringField(
      (t as { workshop_order?: unknown }).workshop_order,
      'site_id',
    ),
  );
}

/** One event per resolved site; with none, a single call that falls back to the request scope (or drops). */
function emitForSites(
  dashboardRealtime: RealtimeEmitter,
  model: string,
  operation: string,
  result: unknown,
  actionOverride: DashboardEntityAction | undefined,
  siteIds: string[],
) {
  if (siteIds.length === 0) {
    emitRealtimeForOperation(
      dashboardRealtime,
      model,
      operation,
      result,
      actionOverride,
    );
    return;
  }
  for (const siteId of siteIds) {
    emitRealtimeForOperation(
      dashboardRealtime,
      model,
      operation,
      result,
      actionOverride,
      siteId,
    );
  }
}

/** Workshop entities whose events follow the site of the request's order (set by the mechanic site guard). */
const REQUEST_SITE_SCOPED_TYPES: ReadonlySet<DashboardEntityType> = new Set([
  'WORKSHOP_TASK',
  'WORKSHOP_TASK_LINE_ITEM',
  'WORKSHOP_MEDIA',
  'LABOR_ENTRY',
]);

function enrichRealtimePayload(
  type: DashboardEntityType,
  result: unknown,
  base: {
    type: DashboardEntityType;
    action: DashboardEntityAction;
    entityId?: string;
  },
  siteHint?: string,
) {
  if (REQUEST_SITE_SCOPED_TYPES.has(type)) {
    // The site of the row's order wins; the request scope of the mechanic guard is the fallback (AUT-2705).
    const siteId = siteHint ?? DashboardRealtimeSiteStorage.current();
    return siteId ? { ...base, siteId } : undefined;
  }
  if (!result || typeof result !== 'object') {
    return base;
  }
  if (type === 'SAVED_VIEW') {
    return { ...base, listPath: readStringField(result, 'list_path') };
  }
  if (type === 'TYRE_SET' || type === 'WORKSHOP_ORDER') {
    return { ...base, siteId: readStringField(result, 'site_id') };
  }
  if (type === 'PAYMENT') {
    return {
      ...base,
      siteId: readStringField(result, 'site_id'),
      status: readStringField(result, 'status'),
    };
  }
  if (type === 'FISCAL_RECEIPT') {
    const payment = (result as Record<string, unknown>).payment;
    return {
      ...base,
      siteId: readStringField(payment, 'site_id'),
      status: readStringField(result, 'state'),
    };
  }
  return base;
}

type QueryParams<R> = {
  model: string;
  args: unknown;
  query: (args: unknown) => Promise<R>;
};

/** Builds a `$allModels` handler that runs the write first and emits its realtime event after it resolves. */
function emitAfterQuery(dashboardRealtime: RealtimeEmitter, operation: string) {
  return async function <R>(
    this: unknown,
    { model, args, query }: QueryParams<R>,
  ): Promise<R> {
    const result = await query(args);
    const siteIds = await resolveOrderSiteIds(
      Prisma.getExtensionContext(this),
      model,
      result,
      args,
    );
    emitForSites(
      dashboardRealtime,
      model,
      operation,
      result,
      undefined,
      siteIds,
    );
    return result;
  };
}

export function createDashboardRealtimeExtension(
  dashboardRealtime: RealtimeEmitter,
) {
  return Prisma.defineExtension({
    name: 'dashboard-realtime',
    query: {
      $allModels: {
        create: emitAfterQuery(dashboardRealtime, 'create'),
        async createMany({ model, args, query }) {
          const result = await query(args);
          if (SideEffectGuard.isDryRun()) {
            recordDryRunCreates(model, args.data);
          }
          return result;
        },
        update: emitAfterQuery(dashboardRealtime, 'update'),
        delete: emitAfterQuery(dashboardRealtime, 'delete'),
        updateMany: emitAfterQuery(dashboardRealtime, 'updateMany'),
        deleteMany: emitAfterQuery(dashboardRealtime, 'deleteMany'),
        async upsert({ model, args, query }) {
          const ctx = Prisma.getExtensionContext(this) as Record<
            string,
            unknown
          >;
          const existed = await upsertTargetExists(ctx, model, args.where);

          const result = await query(args);
          emitForSites(
            dashboardRealtime,
            model,
            'upsert',
            result,
            existed ? 'UPDATED' : 'CREATED',
            await resolveOrderSiteIds(ctx, model, result, args),
          );
          return result;
        },
      },
    },
  });
}
