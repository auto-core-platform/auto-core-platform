import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
  VehicleNoticeStatus,
  VehicleRecordSource,
  VehicleNoticeType,
} from '@prisma/client';
import { dateToDay, dayToDate } from '../vehicle/vehicle-party-date.util.js';
import {
  ApplyRowStaleError,
  resolveImportExternalId,
} from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { createExternalMapping } from './import-external-id.store.js';
import {
  recordImportRowBeforeSnapshot,
  recordImportRowEntityId,
} from './import-row-snapshot.util.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import { assignImportUpdateFields } from './import-update-data.util.js';
import type { ImportJobOptions } from './import.types.js';

export type NoticeApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

type NoticePayload = {
  vehicle_id: string;
  type: VehicleNoticeType;
  title: string;
  body: string | null;
  status: VehicleNoticeStatus;
  due_date: string | null;
  due_mileage: number | null;
  external_ref: string | null;
  resolved_at: string | null;
};

type NoticeState = {
  title: string;
  body: string | null;
  due_date: string | null;
  due_mileage: number | null;
  status: VehicleNoticeStatus;
  resolved_at: string | null;
};

async function createNotice(
  tx: Prisma.TransactionClient,
  ctx: NoticeApplyContext,
  row: ImportApplyRow,
  externalId: string,
  payload: NoticePayload,
): Promise<void> {
  const vehicle = await tx.vehicle.findFirst({
    where: { id: payload.vehicle_id, tenant_id: ctx.tenantId },
    select: { id: true },
  });
  if (!vehicle) {
    throw new ApplyRowStaleError();
  }
  // Resolved by and the workshop order stay unset: legacy provenance, no fake actor or order.
  const created = await tx.vehicleNotice.create({
    data: {
      tenant_id: ctx.tenantId,
      vehicle_id: payload.vehicle_id,
      type: payload.type,
      title: payload.title,
      body: payload.body,
      status: payload.status,
      due_date: dayToDate(payload.due_date),
      due_mileage: payload.due_mileage,
      external_ref: payload.external_ref,
      resolved_at: payload.resolved_at ? new Date(payload.resolved_at) : null,
      source: VehicleRecordSource.LEGACY_IMPORT,
    },
  });
  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.VEHICLE_NOTICE,
    ctx.job.source_system,
    externalId,
    created.id,
    ctx.job.id,
  );
  await recordImportRowEntityId(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    created.id,
  );
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    'VehicleNotice',
    created.id,
    AuditLogAction.CREATE,
    null,
    {
      vehicle_id: created.vehicle_id,
      type: created.type,
      status: created.status,
      due_date: dateToDay(created.due_date),
      due_mileage: created.due_mileage,
      external_ref: created.external_ref,
    },
  );
}

function stateOf(notice: {
  title: string;
  body: string | null;
  due_date: Date | null;
  due_mileage: number | null;
  status: VehicleNoticeStatus;
  resolved_at: Date | null;
}): NoticeState {
  return {
    title: notice.title,
    body: notice.body,
    due_date: dateToDay(notice.due_date),
    due_mileage: notice.due_mileage,
    status: notice.status,
    resolved_at: notice.resolved_at?.toISOString() ?? null,
  };
}

function updateData(
  changes: Record<string, unknown>,
): Prisma.VehicleNoticeUpdateManyMutationInput {
  return {
    ...(changes.title !== undefined ? { title: changes.title as string } : {}),
    ...(changes.body !== undefined ? { body: changes.body } : {}),
    ...(changes.due_date !== undefined
      ? { due_date: dayToDate(changes.due_date as string) }
      : {}),
    ...(changes.due_mileage !== undefined
      ? { due_mileage: changes.due_mileage }
      : {}),
    ...(changes.status !== undefined
      ? {
          status: changes.status as VehicleNoticeStatus,
          resolved_at: new Date(changes.resolved_at as string),
        }
      : {}),
  };
}

/** Updates an OPEN notice only: a resolved notice is never reopened or overwritten. */
async function updateNotice(
  tx: Prisma.TransactionClient,
  ctx: NoticeApplyContext,
  rowNo: number,
  noticeId: string,
  payload: NoticePayload,
  options: ImportJobOptions,
): Promise<void> {
  const before = await tx.vehicleNotice.findFirst({
    where: {
      id: noticeId,
      tenant_id: ctx.tenantId,
      status: VehicleNoticeStatus.OPEN,
    },
  });
  if (!before) {
    throw new ApplyRowStaleError();
  }
  const previous = stateOf(before);
  // A planned notice keeps its title: the campaign task on the order is matched by it.
  const planned = before.resolved_workshop_order_id !== null;
  // So does a date converted to HU/AU (AUT-4309).
  const keepsTitle = planned || before.type === VehicleNoticeType.HU_AU_DUE;
  const changes = assignImportUpdateFields(
    { ...previous },
    [
      ...(keepsTitle ? [] : ([['title', payload.title]] as const)),
      ['body', payload.body],
      ['due_date', payload.due_date],
      ['due_mileage', payload.due_mileage],
    ],
    options,
  );
  if (payload.status !== VehicleNoticeStatus.OPEN) {
    changes.status = payload.status;
    changes.resolved_at = payload.resolved_at;
  }
  const { count } = await tx.vehicleNotice.updateMany({
    where: {
      id: noticeId,
      tenant_id: ctx.tenantId,
      status: VehicleNoticeStatus.OPEN,
    },
    data: {
      ...updateData(changes),
      // Closed by the import, not by the order: the notice no longer points at it.
      ...(planned && changes.status !== undefined
        ? { resolved_workshop_order_id: null }
        : {}),
    },
  });
  if (count === 0) {
    throw new ApplyRowStaleError();
  }
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.job.id,
    rowNo,
    previous,
  );
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    'VehicleNotice',
    noticeId,
    AuditLogAction.UPDATE,
    previous,
    changes,
  );
}

/** Writes one planned vehicle notice row. */
export async function applyVehicleNoticeImportRow(
  tx: Prisma.TransactionClient,
  ctx: NoticeApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const data = row.normalized_json as Record<string, unknown>;
  const externalId = resolveImportExternalId(data, row.external_id);
  const payload = data as unknown as NoticePayload;
  if (row.action === ImportRowAction.CREATE) {
    await createNotice(tx, ctx, row, externalId, payload);
  } else if (row.action === ImportRowAction.UPDATE && row.entity_id) {
    const options = (ctx.job.options_json as ImportJobOptions | null) ?? {};
    await updateNotice(tx, ctx, row.row_no, row.entity_id, payload, options);
  }
}
