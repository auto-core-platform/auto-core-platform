import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
} from '@prisma/client';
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

export type VendorApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

function readBrandIds(payload: Record<string, unknown>): number[] {
  if (!Array.isArray(payload.brand_ids)) {
    return [];
  }
  return payload.brand_ids.filter(
    (id): id is number => typeof id === 'number' && Number.isInteger(id),
  );
}

function pickVendorAuditSnapshot(vendor: {
  name: string;
  account_number: string | null;
  email: string | null;
  supportedBrands?: Array<{ id: number }>;
}): Record<string, unknown> {
  return {
    name: vendor.name,
    account_number: vendor.account_number,
    email: vendor.email,
    brand_ids: (vendor.supportedBrands ?? [])
      .map((b) => b.id)
      .sort((a, b) => a - b),
  };
}

async function createVendor(
  tx: Prisma.TransactionClient,
  ctx: VendorApplyContext,
  rowNo: number,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const brandIds = readBrandIds(payload);
  const created = await tx.vendor.create({
    data: {
      tenant_id: ctx.tenantId,
      name: String(payload.name),
      account_number: String(payload.account_number),
      email: typeof payload.email === 'string' ? payload.email : null,
      supportedBrands:
        brandIds.length > 0
          ? { connect: brandIds.map((id) => ({ id })) }
          : undefined,
    },
    include: { supportedBrands: { select: { id: true } } },
  });

  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.VENDOR,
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
    'Vendor',
    created.id,
    AuditLogAction.CREATE,
    null,
    pickVendorAuditSnapshot(created),
  );
}

async function updateVendor(
  tx: Prisma.TransactionClient,
  ctx: VendorApplyContext,
  row: ImportApplyRow,
  externalId: string,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Promise<void> {
  if (!row.entity_id) {
    throw new ApplyRowStaleError();
  }
  const existing = await tx.vendor.findFirst({
    where: { tenant_id: ctx.tenantId, id: row.entity_id },
    include: { supportedBrands: { select: { id: true } } },
  });
  if (!existing) {
    throw new ApplyRowStaleError();
  }

  const beforeSnapshot = pickVendorAuditSnapshot(existing);
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    beforeSnapshot as Prisma.InputJsonValue,
  );

  const data: Prisma.VendorUpdateInput = assignImportUpdateFields(
    {
      name: existing.name,
      account_number: existing.account_number,
      email: existing.email,
    },
    [
      ['name', payload.name],
      ['account_number', payload.account_number],
      ['email', payload.email],
    ],
    options,
  );

  const brandIds = readBrandIds(payload);
  const fillEmptyOnly = options.fill_empty_only === true;
  if (!fillEmptyOnly || existing.supportedBrands.length === 0) {
    data.supportedBrands = { set: brandIds.map((id) => ({ id })) };
  }

  const updated = await tx.vendor.update({
    where: { id: existing.id },
    data,
    include: { supportedBrands: { select: { id: true } } },
  });

  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.VENDOR,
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
    'Vendor',
    updated.id,
    AuditLogAction.UPDATE,
    beforeSnapshot,
    pickVendorAuditSnapshot(updated),
  );
}

export async function applyVendorImportRow(
  tx: Prisma.TransactionClient,
  ctx: VendorApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as Record<string, unknown>;
  const externalId = resolveImportExternalId(payload, row.external_id);
  const options = (ctx.job.options_json ?? {}) as ImportJobOptions;

  if (row.action === ImportRowAction.CREATE) {
    await createVendor(tx, ctx, row.row_no, externalId, payload);
    return;
  }
  if (row.action === ImportRowAction.UPDATE) {
    await updateVendor(tx, ctx, row, externalId, payload, options);
  }
}
