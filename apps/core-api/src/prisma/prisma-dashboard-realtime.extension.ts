import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma } from '@prisma/client';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type {
  DashboardEntityAction,
  DashboardEntityType,
  EmitDashboardEntityUpdatedInput,
} from '../dashboard-realtime/dashboard-events.types.js';
import { DashboardRealtimeSiteStorage } from '../dashboard-realtime/dashboard-realtime-site.storage.js';
import { DashboardRealtimeDeferStorage } from '../dashboard-realtime/dashboard-realtime-defer.storage.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import { operationToAction } from './prisma-dashboard-realtime.mapper.js';
import { changesWorkshopCapacity } from './prisma-dashboard-realtime.capacity.js';
import {
  recordDryRunChange,
  recordDryRunCreates,
} from './prisma-dashboard-realtime.dry-run.js';
import {
  flattenUniqueWhere,
  upsertTargetExists,
} from './prisma-dashboard-realtime.upsert.js';
import {
  addRecipientsAfterWrite,
  attachStatuses,
  BULK_EVENT_CAP,
  changesRecipient,
  mergeRecipients,
  lookupRouting,
  readContext,
  readEntityId,
  needsRoutingLookup,
  type PreReadResult,
  preReadTargets,
  readSiteId,
  type RealtimeTarget,
} from './prisma-dashboard-realtime.targets.js';

const pendingDashboardRealtimeEmits = new AsyncLocalStorage<
  Map<string, () => void>
>();

/**
 * Keys of events a nested deferred scope (e.g. the audit extension's own transaction) already emitted while the
 * surrounding write was running, so that write does not emit the same event a second time (AUT-2508).
 */
const flushedDuringWrite = new AsyncLocalStorage<Set<string>>();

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
      const flushed = flushedDuringWrite.getStore();
      for (const key of pending.keys()) {
        flushed?.add(key);
      }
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
  LOANER_VEHICLE: true,
  LOANER_BOOKING: true,
  EMPLOYEE: true,
  BANK_TRANSACTION: true,
  REVENUE_GROUP: true,
  INVENTORY_STOCK: true,
  STORAGE_LOCATION: true,
  INVENTORY_COUNT: true,
  BAY: true,
  SITE: true,
  CUSTOMER_NOTE: true,
  SIGNATURE_REQUEST: true,
  ESTIMATE: true,
  WORKSHOP_CAPACITY: true,
  // No model of that name: import publish and snapshot restore each emit it once themselves.
  LEGACY_OPEN_ITEM_SNAPSHOT: true,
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

/** Sends one event, or holds it back until the surrounding transaction committed; `dedupeKey` collapses repeats. */
function dispatchEntityUpdated(
  dashboardRealtime: RealtimeEmitter,
  tenantId: string,
  dedupeKey: string,
  payload: EmitDashboardEntityUpdatedInput,
) {
  if (flushedDuringWrite.getStore()?.has(dedupeKey)) {
    return;
  }
  const send = () => dashboardRealtime.emitEntityUpdated(tenantId, payload);
  const pending = pendingDashboardRealtimeEmits.getStore();
  if (pending) {
    pending.set(dedupeKey, send);
    return;
  }
  send();
}

/** Tells open capacity views of the tenant to reload after a write that changes available hours (AUT-3829). */
function emitCapacityChanged(
  dashboardRealtime: RealtimeEmitter,
  model: string,
  result: unknown,
) {
  const tenantId = getTenantIdFromContext();
  if (
    !tenantId ||
    !changesWorkshopCapacity(model, result) ||
    DashboardRealtimeDeferStorage.isDeferred() ||
    SideEffectGuard.isDryRun()
  ) {
    return;
  }
  dispatchEntityUpdated(
    dashboardRealtime,
    tenantId,
    `${tenantId}:WORKSHOP_CAPACITY`,
    { type: 'WORKSHOP_CAPACITY', action: 'UPDATED', bulk: true },
  );
}

/** Ids and sites resolved by the extension for the write, when the write result alone cannot name them. */
type ResolvedRealtime = {
  targets?: RealtimeTarget[];
  /** Sites of every matched row when a bulk write exceeded the cap. */
  overflowSites?: (string | undefined)[];
  siteId?: string;
  /** Firebase uids of the TECH users the event is for (routing only). */
  recipients?: string[];
};

/** Workshop entities whose events follow the site of the request's order (set by the mechanic site guard). */
const REQUEST_SITE_SCOPED_TYPES: ReadonlySet<DashboardEntityType> = new Set([
  'WORKSHOP_TASK',
  'WORKSHOP_TASK_LINE_ITEM',
  'WORKSHOP_MEDIA',
  'LABOR_ENTRY',
]);

/** The site of the row's order wins; the request scope of the mechanic guard is the fallback; with none, drop. */
function withRequestSiteScope(
  type: DashboardEntityType,
  payload: EmitDashboardEntityUpdatedInput,
): EmitDashboardEntityUpdatedInput | undefined {
  if (!REQUEST_SITE_SCOPED_TYPES.has(type) || payload.siteId) {
    return payload;
  }
  const siteId = DashboardRealtimeSiteStorage.current();
  return siteId ? { ...payload, siteId } : undefined;
}

type EmitFn = (payload: EmitDashboardEntityUpdatedInput) => void;

function emitTargets(
  emit: EmitFn,
  type: DashboardEntityType,
  action: DashboardEntityAction,
  resolved: ResolvedRealtime,
) {
  if (resolved.overflowSites) {
    for (const siteId of resolved.overflowSites) {
      emit({ type, action, bulk: true, ...(siteId ? { siteId } : {}) });
    }
    return;
  }
  for (const target of resolved.targets ?? []) {
    emit({
      type,
      action,
      entityId: target.id,
      ...(target.siteId ? { siteId: target.siteId } : {}),
      ...(target.status ? { status: target.status } : {}),
      ...(target.recipients ? { techRecipients: target.recipients } : {}),
    });
  }
}

export function emitRealtimeForOperation(
  dashboardRealtime: RealtimeEmitter,
  model: string,
  operation: string,
  result: unknown,
  actionOverride?: DashboardEntityAction,
  resolved?: ResolvedRealtime,
) {
  const action = actionOverride ?? operationToAction(operation);
  emitCapacityChanged(dashboardRealtime, model, result);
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

  const emit: EmitFn = (scoped) => {
    const payload = withRequestSiteScope(type, scoped);
    if (!payload) {
      // Site-scoped workshop event without a resolvable site: never sent tenant-wide (AUT-2705).
      return;
    }
    const dedupeKey = `${tenantId}:${type}:${action}:${payload.siteId ?? ''}:${payload.entityId ?? 'bulk'}`;
    dispatchEntityUpdated(dashboardRealtime, tenantId, dedupeKey, payload);
  };

  if (resolved?.targets) {
    emitTargets(emit, type, action, resolved);
    return;
  }

  const entityId = readEntityId(type, result);
  if (!entityId) {
    // Id-less results (updateMany/deleteMany `{ count }`) cannot be addressed; the extension resolves ids beforehand.
    return;
  }
  const enriched = enrichRealtimePayload(type, result, {
    type,
    action,
    entityId,
  });
  const siteId = enriched.siteId ?? resolved?.siteId;
  emit({
    ...enriched,
    ...(siteId ? { siteId } : {}),
    ...(resolved?.recipients ? { techRecipients: resolved.recipients } : {}),
  });
}

function readStringField(obj: unknown, key: string): string | undefined {
  if (!obj || typeof obj !== 'object') {
    return undefined;
  }
  const value = (obj as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

function enrichRealtimePayload(
  type: DashboardEntityType,
  result: unknown,
  base: {
    type: DashboardEntityType;
    action: DashboardEntityAction;
    entityId: string;
  },
): EmitDashboardEntityUpdatedInput & { entityId: string } {
  if (!result || typeof result !== 'object') {
    return base;
  }
  if (type === 'SAVED_VIEW') {
    return { ...base, listPath: readStringField(result, 'list_path') };
  }
  if (type === 'TYRE_SET') {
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
  const siteId = readSiteId(type, result);
  return siteId ? { ...base, siteId } : base;
}

type QueryParams<R> = {
  model: string;
  args: unknown;
  query: (args: unknown) => Promise<R>;
};

type WriteArgs = { where?: unknown };

function realtimeTypeFor(model: string): DashboardEntityType | null {
  if (
    DashboardRealtimeDeferStorage.isDeferred() ||
    SideEffectGuard.isDryRun() ||
    !getTenantIdFromContext()
  ) {
    return null;
  }
  return modelNameToEntityType(model);
}

/** Resolves the site and the TECH recipient of a single written row when the result cannot name them. */
async function resolveSingleWrite(
  ctx: unknown,
  model: string,
  operation: string,
  result: unknown,
  preRouting: RoutingFields | undefined,
): Promise<ResolvedRealtime | undefined> {
  const type = realtimeTypeFor(model);
  if (!type) {
    return undefined;
  }
  if (preRouting) {
    return preRouting;
  }
  const id = readEntityId(type, result);
  if (!id || operation === 'delete' || !needsRoutingLookup(type, result)) {
    return undefined;
  }
  const routing = await lookupRouting(ctx, model, type, id);
  return routing.siteId || routing.recipients ? routing : undefined;
}

type RoutingFields = Pick<ResolvedRealtime, 'siteId' | 'recipients'>;

/** Their services emit the slim event (listPath, site) for bulk writes themselves; an extension event would duplicate it. */
const EXPLICIT_BULK_EMIT_TYPES: ReadonlySet<DashboardEntityType> = new Set([
  'SAVED_VIEW',
  'TYRE_SET',
]);

type PreWrite = {
  preRead?: PreReadResult;
  preRouting?: RoutingFields;
  /** Recipients of a single row before a write that reassigns it. */
  previousRecipients?: string[];
};

async function preReadBulk(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  args: WriteArgs,
): Promise<PreWrite> {
  if (EXPLICIT_BULK_EMIT_TYPES.has(type)) {
    return {};
  }
  return { preRead: await preReadTargets(ctx, model, type, args.where) };
}

async function preReadDeleted(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  args: WriteArgs,
): Promise<PreWrite> {
  if (!needsRoutingLookup(type)) {
    return {};
  }
  const [target] =
    (await preReadTargets(ctx, model, type, args.where))?.targets ?? [];
  return {
    preRouting: { siteId: target?.siteId, recipients: target?.recipients },
  };
}

async function preReadReassigned(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  args: WriteArgs,
): Promise<PreWrite> {
  if (!needsRoutingLookup(type) || !changesRecipient(args)) {
    return {};
  }
  const where = flattenUniqueWhere(args.where);
  const [target] =
    (await preReadTargets(ctx, model, type, where))?.targets ?? [];
  return { previousRecipients: target?.recipients };
}

/** Reads what the write will destroy or change: bulk ids and sites, or the routing behind a relation before a delete. */
async function preReadForWrite(
  ctx: unknown,
  model: string,
  operation: string,
  args: WriteArgs,
): Promise<PreWrite> {
  const type = realtimeTypeFor(model);
  if (!type) {
    return {};
  }
  if (operation === 'updateMany' || operation === 'deleteMany') {
    return preReadBulk(ctx, model, type, args);
  }
  if (operation === 'update') {
    return preReadReassigned(ctx, model, type, args);
  }
  return operation === 'delete' ? preReadDeleted(ctx, model, type, args) : {};
}

/** A single write that reassigned the row also reaches the mechanic it was taken from. */
async function resolveSingleWithPrevious(
  ctx: unknown,
  model: string,
  operation: string,
  result: unknown,
  pre: PreWrite,
): Promise<ResolvedRealtime | undefined> {
  const resolved = await resolveSingleWrite(
    ctx,
    model,
    operation,
    result,
    pre.preRouting,
  );
  if (!pre.previousRecipients) {
    return resolved;
  }
  return {
    ...resolved,
    recipients: mergeRecipients(pre.previousRecipients, resolved?.recipients),
  };
}

/** The pre-read targets of a bulk write, completed with what only the written rows can tell. */
async function completeBulkTargets(
  ctx: unknown,
  model: string,
  type: DashboardEntityType,
  args: WriteArgs,
  targets: RealtimeTarget[],
): Promise<RealtimeTarget[]> {
  const withStatus = await attachStatuses(ctx, model, type, targets);
  return changesRecipient(args)
    ? addRecipientsAfterWrite(ctx, model, type, withStatus)
    : withStatus;
}

async function resolveAfterWrite(
  ctx: unknown,
  model: string,
  operation: string,
  args: WriteArgs,
  result: unknown,
  pre: PreWrite,
): Promise<ResolvedRealtime | undefined> {
  const type = realtimeTypeFor(model);
  if (operation !== 'updateMany' && operation !== 'deleteMany') {
    return resolveSingleWithPrevious(ctx, model, operation, result, pre);
  }
  if (!type || !pre.preRead) {
    return undefined;
  }
  const { targets, overflowSites } = pre.preRead;
  return {
    overflowSites,
    targets:
      operation === 'updateMany' && !overflowSites
        ? await completeBulkTargets(ctx, model, type, args, targets)
        : targets,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

/**
 * Row-lock writes change no data and must not emit (AUT-2605): a bay "touch" (`data: { updatedAt }`, scheduling
 * and booking guards) and a site re-activation of an already active site (`is_active: true` where `is_active: true`).
 */
function isRowLockWrite(model: string, args: unknown): boolean {
  if (!isRecord(args) || !isRecord(args.data)) {
    return false;
  }
  const keys = Object.keys(args.data);
  if (model === 'Bay') {
    return keys.length === 1 && keys[0] === 'updatedAt';
  }
  const where = isRecord(args.where) ? args.where : {};
  return (
    model === 'Site' &&
    keys.length === 1 &&
    args.data.is_active === true &&
    where.is_active === true
  );
}

/**
 * Builds a `$allModels` handler that runs the write first and emits its realtime event after it resolves.
 * Bulk writes read the matching ids (and sites) beforehand, so every event names its row (AUT-2508); a delete of a
 * row whose site lives behind a relation reads that site beforehand too.
 */
function emitAfterQuery(
  dashboardRealtime: RealtimeEmitter,
  operation: string,
  client: unknown,
) {
  return async function (
    this: unknown,
    { model, args, query }: QueryParams<unknown>,
  ) {
    // A query handler may run without an extension context; the client the extension was applied to reads then.
    const ctx = readContext(Prisma.getExtensionContext(this), client, model);
    if (isRowLockWrite(model, args)) {
      return query(args);
    }
    const pre = await preReadForWrite(ctx, model, operation, args as WriteArgs);
    const flushed = new Set<string>();
    const result = await flushedDuringWrite.run(
      flushed,
      async () => await query(args),
    );
    const resolved = await resolveAfterWrite(
      ctx,
      model,
      operation,
      args as WriteArgs,
      result,
      pre,
    );
    flushedDuringWrite.run(flushed, () =>
      emitRealtimeForOperation(
        dashboardRealtime,
        model,
        operation,
        result,
        undefined,
        resolved,
      ),
    );
    return result;
  };
}

/**
 * First receipts create stock rows with `createMany`, which never emits. A stock list must still learn about the new
 * part at that site, so the one batch write that creates `InventoryStock` rows emits per (part, site).
 */
function emitCreatedStockRows(
  dashboardRealtime: RealtimeEmitter,
  model: string,
  data: unknown,
) {
  if (
    modelNameToEntityType(model) !== 'INVENTORY_STOCK' ||
    SideEffectGuard.isDryRun()
  ) {
    return;
  }
  const rows = (Array.isArray(data) ? data : [data]) as Record<
    string,
    unknown
  >[];
  const targets = new Map<string, RealtimeTarget>();
  for (const row of rows) {
    const id = readEntityId('INVENTORY_STOCK', row);
    const siteId = readSiteId('INVENTORY_STOCK', row);
    if (id) {
      targets.set(`${id}:${siteId ?? ''}`, {
        id,
        ...(siteId ? { siteId } : {}),
      });
    }
  }
  emitRealtimeForOperation(
    dashboardRealtime,
    model,
    'create',
    undefined,
    'CREATED',
    {
      targets: [...targets.values()],
      ...(targets.size > BULK_EVENT_CAP
        ? {
            overflowSites: [
              ...new Set([...targets.values()].map((t) => t.siteId)),
            ],
          }
        : {}),
    },
  );
}

export function createDashboardRealtimeExtension(
  dashboardRealtime: RealtimeEmitter,
) {
  return Prisma.defineExtension((client) =>
    client.$extends({
      name: 'dashboard-realtime',
      query: {
        $allModels: {
          create: emitAfterQuery(dashboardRealtime, 'create', client),
          async createMany({ model, args, query }) {
            const result = await query(args);
            if (SideEffectGuard.isDryRun()) {
              recordDryRunCreates(model, args.data);
            }
            emitCreatedStockRows(dashboardRealtime, model, args.data);
            emitCapacityChanged(dashboardRealtime, model, result);
            return result;
          },
          update: emitAfterQuery(dashboardRealtime, 'update', client),
          delete: emitAfterQuery(dashboardRealtime, 'delete', client),
          updateMany: emitAfterQuery(dashboardRealtime, 'updateMany', client),
          deleteMany: emitAfterQuery(dashboardRealtime, 'deleteMany', client),
          async upsert({ model, args, query }) {
            if (!SideEffectGuard.isDryRun() && !realtimeTypeFor(model)) {
              const unmapped = await query(args);
              emitCapacityChanged(dashboardRealtime, model, unmapped);
              return unmapped;
            }
            const ctx = readContext(
              Prisma.getExtensionContext(this),
              client,
              model,
            ) as Record<string, unknown>;
            const existed = await upsertTargetExists(ctx, model, args.where);

            const flushed = new Set<string>();
            const result = await flushedDuringWrite.run(
              flushed,
              async () => await query(args),
            );
            const resolved = await resolveSingleWrite(
              ctx,
              model,
              'upsert',
              result,
              undefined,
            );
            flushedDuringWrite.run(flushed, () =>
              emitRealtimeForOperation(
                dashboardRealtime,
                model,
                'upsert',
                result,
                existed ? 'UPDATED' : 'CREATED',
                resolved,
              ),
            );
            return result;
          },
        },
      },
    }),
  );
}
