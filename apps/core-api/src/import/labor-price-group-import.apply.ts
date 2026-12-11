import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
} from '@prisma/client';
import {
  recordRateFrom,
  toIsoDate,
} from '../labor/labor-price-group-rate.helpers.js';
import {
  ApplyRowStaleError,
  resolveImportExternalId,
} from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import {
  createExternalMapping,
  upsertExternalMapping,
} from './import-external-id.store.js';
import {
  recordImportRowBeforeSnapshot,
  recordImportRowEntityId,
} from './import-row-snapshot.util.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import { assignImportUpdateFields } from './import-update-data.util.js';
import type { ImportJobOptions } from './import.types.js';

export type LaborPriceGroupApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

const AUDIT_ENTITY = 'LaborPriceGroup';

function snapshot(group: {
  code: string;
  name: string;
  hourly_rate: Prisma.Decimal;
  is_active: boolean;
}): Record<string, unknown> {
  return {
    code: group.code,
    name: group.name,
    hourly_rate: group.hourly_rate.toFixed(2),
    is_active: group.is_active,
  };
}

async function createGroup(
  tx: Prisma.TransactionClient,
  ctx: LaborPriceGroupApplyContext,
  rowNo: number,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const created = await tx.laborPriceGroup.create({
    data: {
      tenant_id: ctx.tenantId,
      code: String(payload.code),
      name: String(payload.name),
      hourly_rate: new Prisma.Decimal(String(payload.hourly_rate)),
      is_active: payload.is_active !== false,
    },
  });
  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.LABOR_PRICE_GROUP,
    ctx.job.source_system,
    externalId,
    created.id,
    ctx.job.id,
  );
  await recordImportRowEntityId(
    tx,
    ctx.tenantId,
    ctx.job.id,
    rowNo,
    created.id,
  );
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    AUDIT_ENTITY,
    created.id,
    AuditLogAction.CREATE,
    null,
    snapshot(created),
  );
}

async function updateGroup(
  tx: Prisma.TransactionClient,
  ctx: LaborPriceGroupApplyContext,
  row: ImportApplyRow,
  externalId: string,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Promise<void> {
  const existing = row.entity_id
    ? await tx.laborPriceGroup.findFirst({
        where: { tenant_id: ctx.tenantId, id: row.entity_id },
        include: { rates: true },
      })
    : null;
  if (!existing) {
    throw new ApplyRowStaleError();
  }
  const before = snapshot(existing);
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    before as Prisma.InputJsonValue,
  );
  const data = assignImportUpdateFields(
    { name: existing.name },
    [
      ['name', payload.name],
      ['hourly_rate', payload.hourly_rate],
      ['is_active', payload.is_active],
    ],
    options,
  );
  if (data.hourly_rate !== undefined) {
    // Rate rows win over the base column, so an imported rate must be recorded as one.
    await recordRateFrom(
      tx,
      existing,
      new Prisma.Decimal(String(payload.hourly_rate)),
      toIsoDate(new Date()),
      toIsoDate(new Date()),
    );
  }
  const updated = await tx.laborPriceGroup.update({
    where: { id: existing.id },
    data,
  });
  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.LABOR_PRICE_GROUP,
    ctx.job.source_system,
    externalId,
    updated.id,
    ctx.job.id,
  );
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    AUDIT_ENTITY,
    updated.id,
    AuditLogAction.UPDATE,
    before,
    snapshot(updated),
  );
}

/** Writes one planned price group row. Groups are never deleted by an import. */
export async function applyLaborPriceGroupImportRow(
  tx: Prisma.TransactionClient,
  ctx: LaborPriceGroupApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as Record<string, unknown>;
  const externalId = resolveImportExternalId(payload, row.external_id);
  const options = (ctx.job.options_json ?? {}) as ImportJobOptions;
  if (row.action === ImportRowAction.CREATE) {
    await createGroup(tx, ctx, row.row_no, externalId, payload);
  } else if (row.action === ImportRowAction.UPDATE) {
    await updateGroup(tx, ctx, row, externalId, payload, options);
  }
}
