import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma } from '@prisma/client';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type {
  DashboardEntityAction,
  DashboardEntityType,
  EmitDashboardEntityUpdatedInput,
} from '../dashboard-realtime/dashboard-events.types.js';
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
import { upsertTargetExists } from './prisma-dashboard-realtime.upsert.js';
import {
  lookupSiteId,
  preReadTargets,
  readSiteId,
  type RealtimeTarget,
} from './prisma-dashboard-realtime.targets.js';

/** Above this many rows a bulk write emits one summary event per site instead of one event per row. */
export const BULK_EVENT_CAP = 200;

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

/** Ids and sites resolved by the extension for the write, when the write result alone cannot name them. */
type ResolvedRealtime = { targets?: RealtimeTarget[]; siteId?: string };

type EmitFn = (payload: EmitDashboardEntityUpdatedInput) => void;

function emitTargets(
  emit: EmitFn,
  type: DashboardEntityType,
  action: DashboardEntityAction,
  targets: RealtimeTarget[],
) {
  if (targets.length <= BULK_EVENT_CAP) {
    for (const target of targets) {
      emit({
        type,
        action,
        entityId: target.id,
        ...(target.siteId ? { siteId: target.siteId } : {}),
      });
    }
    return;
  }
  const sites = new Set(targets.map((target) => target.siteId));
  for (const siteId of sites) {
    emit({ type, action, bulk: true, ...(siteId ? { siteId } : {}) });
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

  const pending = pendingDashboardRealtimeEmits.getStore();
  const emit: EmitFn = (payload) => {
    if (pending) {
      const dedupeKey = `${tenantId}:${type}:${action}:${payload.entityId ?? `bulk:${payload.siteId ?? ''}`}`;
      pending.set(dedupeKey, () =>
        dashboardRealtime.emitEntityUpdated(tenantId, payload),
      );
      return;
    }
    dashboardRealtime.emitEntityUpdated(tenantId, payload);
  };

  if (resolved?.targets) {
    emitTargets(emit, type, action, resolved.targets);
    return;
  }

  const entityId = extractEntityId(result);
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
  emit(siteId ? { ...enriched, siteId } : enriched);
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

/** Resolves the site of a single written row when the result did not load the relation path. */
async function resolveSingleWrite(
  ctx: unknown,
  model: string,
  operation: string,
  args: WriteArgs,
  result: unknown,
  preSiteId: string | undefined,
): Promise<ResolvedRealtime | undefined> {
  const type = realtimeTypeFor(model);
  if (!type || preSiteId) {
    return preSiteId ? { siteId: preSiteId } : undefined;
  }
  const id = extractEntityId(result);
  if (!id || readSiteId(type, result) || operation === 'delete') {
    return undefined;
  }
  const siteId = await lookupSiteId(ctx, model, type, id);
  return siteId ? { siteId } : undefined;
}

/**
 * Builds a `$allModels` handler that runs the write first and emits its realtime event after it resolves.
 * Bulk writes read the matching ids (and sites) beforehand, so every event names its row (AUT-2508); a delete of a
 * row whose site lives behind a relation reads that site beforehand too.
 */
function emitAfterQuery(dashboardRealtime: RealtimeEmitter, operation: string) {
  const isBulk = operation === 'updateMany' || operation === 'deleteMany';
  return async function (
    this: unknown,
    { model, args, query }: QueryParams<unknown>,
  ) {
    const ctx = Prisma.getExtensionContext(this);
    const type = realtimeTypeFor(model);
    let targets: RealtimeTarget[] | undefined;
    let preSiteId: string | undefined;
    if (type && isBulk) {
      targets = await preReadTargets(
        ctx,
        model,
        type,
        (args as WriteArgs).where,
      );
    } else if (type && operation === 'delete') {
      const [target] =
        (await preReadTargets(ctx, model, type, (args as WriteArgs).where)) ??
        [];
      preSiteId = target?.siteId;
    }
    const result = await query(args);
    const resolved = isBulk
      ? targets && { targets }
      : await resolveSingleWrite(
          ctx,
          model,
          operation,
          args as WriteArgs,
          result,
          preSiteId,
        );
    emitRealtimeForOperation(
      dashboardRealtime,
      model,
      operation,
      result,
      undefined,
      resolved,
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
          const resolved = await resolveSingleWrite(
            ctx,
            model,
            'upsert',
            args,
            result,
            undefined,
          );
          emitRealtimeForOperation(
            dashboardRealtime,
            model,
            'upsert',
            result,
            existed ? 'UPDATED' : 'CREATED',
            resolved,
          );
          return result;
        },
      },
    },
  });
}
