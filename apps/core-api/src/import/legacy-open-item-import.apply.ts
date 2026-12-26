import { createHash } from 'node:crypto';
import {
  AuditLogAction,
  ImportRowAction,
  LegacyDocumentOrigin,
  LegacyDocumentType,
  MigrationRunStatus,
  Prisma,
} from '@prisma/client';
import {
  ApplyRowStaleError,
  resolveImportExternalId,
} from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { recordImportRowEntityId } from './import-row-snapshot.util.js';
import { legacyRetainUntil } from './legacy-document-retention.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import type { NormalizedOpenItemRow } from './legacy-open-item-import.logic.js';

export type OpenItemApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

/** Earliest open (remaining > 0) instalment due date; the SQL overdue filter reads it instead of the JSON payload. */
export function firstInstalmentDate(
  instalments: NormalizedOpenItemRow['instalments'],
): Date | null {
  const first = instalments
    .filter((entry) => Number(entry.remaining_amount) > 0)
    .map((entry) => entry.due_date)
    .sort()[0];
  return first ? new Date(`${first}T00:00:00.000Z`) : null;
}

export function openItemPayload(row: NormalizedOpenItemRow) {
  return {
    item_type: row.item_type,
    document_external_id: row.document_external_id,
    legal_entity_code: row.legal_entity_code,
    site_code: row.site_code,
    original_amount: row.original_amount,
    balance_as_of: row.balance_as_of,
    instalments: row.instalments,
  };
}

function payloadSha(payload: object): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function auditCreatedOpenItem(
  tx: Prisma.TransactionClient,
  ctx: OpenItemApplyContext,
  documentId: string,
  snapshot: Record<string, string>,
): Promise<void> {
  const { audit, tenantId, actorUserId, job } = ctx;
  return audit.writeEntityAudit(
    tx,
    tenantId,
    actorUserId,
    job.id,
    'LegacyDocument',
    documentId,
    AuditLogAction.CREATE,
    null,
    snapshot,
  );
}

function snapshotAsOf(manifest: Prisma.JsonValue | null): string | null {
  return (
    (manifest as { open_items_as_of?: string } | null)?.open_items_as_of ?? null
  );
}

/** Writes one open item of the job's snapshot. A replay of the same row is a no-op; a changed row conflicts. */
export async function applyLegacyOpenItemRow(
  tx: Prisma.TransactionClient,
  ctx: OpenItemApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  if (row.action !== ImportRowAction.CREATE) {
    return;
  }
  const item = row.normalized_json as unknown as NormalizedOpenItemRow;
  const externalId = resolveImportExternalId(
    row.normalized_json as Record<string, unknown>,
    row.external_id,
  );
  const job = await tx.importJob.findFirst({
    where: { id: ctx.job.id, tenant_id: ctx.tenantId },
    select: { migration_run_id: true },
  });
  if (!job?.migration_run_id || !item.customer_id) {
    throw new ApplyRowStaleError();
  }
  const run = await tx.migrationRun.findFirst({
    where: { id: job.migration_run_id, tenant_id: ctx.tenantId },
    select: {
      legal_entity_id: true,
      manifest_json: true,
      legal_entity: { select: { country_iso: true } },
    },
  });
  // Planning only compares rows within one slice; the run is the authority for the whole file.
  if (
    !run ||
    run.legal_entity_id !== item.legal_entity_id ||
    snapshotAsOf(run.manifest_json) !== item.balance_as_of
  ) {
    throw new ApplyRowStaleError();
  }
  const customer = await tx.customer.findFirst({
    where: { id: item.customer_id, tenant_id: ctx.tenantId },
    select: { id: true },
  });
  if (!customer) {
    throw new ApplyRowStaleError();
  }
  const payload = openItemPayload(item);
  const sha = payloadSha(payload);
  const existing = await tx.legacyDocument.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      migration_run_id: job.migration_run_id,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      external_id: externalId,
    },
    select: { id: true, payload_sha256: true },
  });
  if (existing) {
    if (existing.payload_sha256 !== sha) {
      throw new ApplyRowStaleError();
    }
    await recordImportRowEntityId(
      tx,
      ctx.tenantId,
      ctx.job.id,
      row.row_no,
      existing.id,
    );
    return;
  }
  const created = await tx.legacyDocument.create({
    data: {
      tenant_id: ctx.tenantId,
      legal_entity_id: item.legal_entity_id,
      source_system: ctx.job.source_system,
      external_id: externalId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      origin: LegacyDocumentOrigin.PRIOR_SYSTEM,
      doc_no: item.doc_no,
      doc_date: new Date(`${item.doc_date}T00:00:00.000Z`),
      customer_id: item.customer_id,
      currency: item.currency,
      // The open item carries one signed amount; VAT is never guessed (CSV 1.1).
      net_total: new Prisma.Decimal(item.original_amount),
      vat_total: new Prisma.Decimal('0.00'),
      gross_total: new Prisma.Decimal(item.original_amount),
      remaining_amount: new Prisma.Decimal(item.remaining_amount),
      due_date: item.due_date
        ? new Date(`${item.due_date}T00:00:00.000Z`)
        : null,
      instalment_due_date: firstInstalmentDate(item.instalments),
      payload_json: payload,
      payload_sha256: sha,
      retain_until: legacyRetainUntil(
        item.doc_date,
        LegacyDocumentType.OPEN_ITEM,
        run.legal_entity.country_iso,
      ),
      legal_hold: item.legal_hold,
      import_job_id: ctx.job.id,
      migration_run_id: job.migration_run_id,
    },
  });
  await auditCreatedOpenItem(tx, ctx, created.id, {
    doc_type: 'OPEN_ITEM',
    external_id: externalId,
    doc_no: item.doc_no,
  });
  await recordImportRowEntityId(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    created.id,
  );
}

export type PublishedOpenItemSnapshot = { asOf: string | null };

/**
 * Makes the job's snapshot the current one: older snapshots of the same legal entity are marked
 * superseded and kept (only already published ones). Run only after every row of the job applied.
 * Returns the snapshot when this call published it, null when the run was published before.
 */
export async function publishOpenItemSnapshot(
  tx: Prisma.TransactionClient,
  tenantId: string,
  runId: string,
): Promise<PublishedOpenItemSnapshot | null> {
  const run = await tx.migrationRun.findFirst({
    where: { id: runId, tenant_id: tenantId },
    select: { legal_entity_id: true, manifest_json: true },
  });
  if (!run) {
    throw new ApplyRowStaleError();
  }
  // Publishes of one legal entity are serialised: the row lock is held until commit, so a concurrent
  // publish waits here and then sees the state the first one published (tenant and legal entity scoped).
  await tx.legalEntity.updateMany({
    where: { id: run.legal_entity_id, tenant_id: tenantId },
    data: { updatedAt: new Date() },
  });
  // The control sum covers every applied row, however many apply batches the job took.
  const total = await tx.legacyDocument.aggregate({
    where: {
      tenant_id: tenantId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      migration_run_id: runId,
    },
    _sum: { remaining_amount: true },
    _count: { _all: true },
  });
  await tx.legacyDocument.updateMany({
    where: {
      tenant_id: tenantId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      legal_entity_id: run.legal_entity_id,
      migration_run_id: { not: runId },
      // Only published snapshots are replaced, never rows of a run that is still importing.
      migration_run: { is: { status: MigrationRunStatus.APPLIED } },
      superseded_by_run_id: null,
    },
    data: { superseded_by_run_id: runId },
  });
  // Visible rows of this run must equal what the file delivered; otherwise nothing is published.
  const visible = await tx.legacyDocument.aggregate({
    where: {
      tenant_id: tenantId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      migration_run_id: runId,
      superseded_by_run_id: null,
    },
    _sum: { remaining_amount: true },
    _count: { _all: true },
  });
  if (
    visible._count._all !== total._count._all ||
    !(visible._sum.remaining_amount ?? new Prisma.Decimal(0)).equals(
      total._sum.remaining_amount ?? new Prisma.Decimal(0),
    )
  ) {
    throw new ApplyRowStaleError();
  }
  const published = await tx.migrationRun.updateMany({
    where: {
      id: runId,
      tenant_id: tenantId,
      status: { not: MigrationRunStatus.APPLIED },
    },
    data: {
      status: MigrationRunStatus.APPLIED,
      manifest_json: {
        ...(run.manifest_json as Prisma.JsonObject),
        control_sum: (
          total._sum.remaining_amount ?? new Prisma.Decimal(0)
        ).toFixed(2),
      },
    },
  });
  return published.count === 1
    ? { asOf: snapshotAsOf(run.manifest_json) }
    : null;
}
