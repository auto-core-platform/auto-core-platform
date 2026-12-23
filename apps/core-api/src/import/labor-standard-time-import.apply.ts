import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
} from '@prisma/client';
import {
  ApplyRowStaleError,
  ImportRowDomainError,
  resolveImportExternalId,
} from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { upsertExternalMapping } from './import-external-id.store.js';
import {
  recordImportRowBeforeSnapshot,
  recordImportRowEntityId,
} from './import-row-snapshot.util.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import {
  LABOR_FITMENT_OVERLAP_ISSUE,
  standardTimesOverlap,
  type StandardTimeQualifier,
} from './labor-standard-time-overlap.js';

export type StandardTimeApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

const AUDIT_ENTITY = 'LaborFitment';

function snapshot(fitment: {
  make: string;
  model: string;
  year_from: number | null;
  year_to: number | null;
  engine_code: string | null;
  standard_aw: Prisma.Decimal | null;
}): Record<string, unknown> {
  return {
    make: fitment.make,
    model: fitment.model,
    year_from: fitment.year_from,
    year_to: fitment.year_to,
    engine_code: fitment.engine_code,
    standard_aw: fitment.standard_aw?.toFixed(2) ?? null,
  };
}

function decimalOf(value: unknown): Prisma.Decimal {
  return new Prisma.Decimal(String(value));
}

/**
 * Refuses a new time that overlaps a stored one, which another job may have
 * added since this row was planned. The target itself has no time yet.
 */
async function assertNoOverlap(
  tx: Prisma.TransactionClient,
  tenantId: string,
  operationId: string,
  qualifier: StandardTimeQualifier,
): Promise<void> {
  const stored = await tx.laborFitment.findMany({
    where: {
      tenant_id: tenantId,
      labor_operation_id: operationId,
      standard_aw: { not: null },
    },
  });
  if (stored.some((other) => standardTimesOverlap(qualifier, other))) {
    throw new ImportRowDomainError(
      LABOR_FITMENT_OVERLAP_ISSUE.code,
      LABOR_FITMENT_OVERLAP_ISSUE.message,
    );
  }
}

async function createFitment(
  tx: Prisma.TransactionClient,
  ctx: StandardTimeApplyContext,
  rowNo: number,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const operation = await tx.laborOperation.findFirst({
    where: { tenant_id: ctx.tenantId, id: String(payload.labor_operation_id) },
    select: { id: true },
  });
  if (!operation) {
    throw new ApplyRowStaleError();
  }
  await assertNoOverlap(
    tx,
    ctx.tenantId,
    operation.id,
    payload as unknown as StandardTimeQualifier,
  );
  const created = await tx.laborFitment.create({
    data: {
      tenant_id: ctx.tenantId,
      labor_operation_id: operation.id,
      make: String(payload.make),
      model: String(payload.model),
      year_from: (payload.year_from as number | null) ?? null,
      year_to: (payload.year_to as number | null) ?? null,
      engine_code: (payload.engine_code as string | null) ?? null,
      standard_aw: decimalOf(payload.standard_aw),
    },
  });
  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.LABOR_STANDARD_TIME,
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

async function updateFitment(
  tx: Prisma.TransactionClient,
  ctx: StandardTimeApplyContext,
  row: ImportApplyRow,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const existing = row.entity_id
    ? await tx.laborFitment.findFirst({
        where: { tenant_id: ctx.tenantId, id: row.entity_id },
      })
    : null;
  if (!existing) {
    throw new ApplyRowStaleError();
  }
  // Changing a time stays possible, so stored overlaps can be corrected.
  if (existing.standard_aw === null) {
    await assertNoOverlap(
      tx,
      ctx.tenantId,
      existing.labor_operation_id,
      existing,
    );
  }
  const before = snapshot(existing);
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    before as Prisma.InputJsonValue,
  );
  const updated = await tx.laborFitment.update({
    where: { id: existing.id },
    data: { standard_aw: decimalOf(payload.standard_aw) },
  });
  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.LABOR_STANDARD_TIME,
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

/** Writes one planned standard time row. Fitments are never deleted by an import. */
export async function applyStandardTimeImportRow(
  tx: Prisma.TransactionClient,
  ctx: StandardTimeApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as Record<string, unknown>;
  const externalId = resolveImportExternalId(payload, row.external_id);
  if (row.action === ImportRowAction.CREATE) {
    await createFitment(tx, ctx, row.row_no, externalId, payload);
  } else if (row.action === ImportRowAction.UPDATE) {
    await updateFitment(tx, ctx, row, externalId, payload);
  }
}
