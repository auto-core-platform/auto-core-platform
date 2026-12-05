import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  LaborPackageItemType,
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
import { resolveLaborMakeBrandId } from './labor-operation-make.js';

export type LaborPackageApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

type Payload = Record<string, unknown>;

const toDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown) => (typeof v === 'number' ? v : null);

async function findOrCreatePackage(
  tx: Prisma.TransactionClient,
  ctx: LaborPackageApplyContext,
  payload: Payload,
) {
  const code = String(payload.code);
  const existing = await tx.laborPackage.findFirst({
    where: { tenant_id: ctx.tenantId, code },
  });
  if (existing) {
    return existing;
  }
  const make = str(payload.make);
  return tx.laborPackage.create({
    data: {
      tenant_id: ctx.tenantId,
      code,
      name: String(payload.name),
      description: str(payload.description),
      is_active: payload.is_active !== false,
      make_brand_id: make
        ? await resolveLaborMakeBrandId(tx, ctx.tenantId, make)
        : null,
    },
  });
}

function versionData(payload: Payload) {
  const price = num(payload.fixed_price_net);
  return {
    valid_from: toDay(String(payload.valid_from)),
    valid_to: str(payload.valid_to) ? toDay(String(payload.valid_to)) : null,
    fixed_price_net: price === null ? null : new Prisma.Decimal(price),
    fit_make: str(payload.make),
    fit_model: str(payload.fit_model),
    fit_year_from: num(payload.fit_year_from),
    fit_year_to: num(payload.fit_year_to),
  };
}

async function audit(
  tx: Prisma.TransactionClient,
  ctx: LaborPackageApplyContext,
  entity: string,
  id: string,
  action: AuditLogAction,
  before: Payload | null,
  after: Payload,
) {
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    entity,
    id,
    action,
    before,
    after,
  );
}

async function createVersion(
  tx: Prisma.TransactionClient,
  ctx: LaborPackageApplyContext,
  rowNo: number,
  externalId: string,
  payload: Payload,
) {
  const pkg = await findOrCreatePackage(tx, ctx, payload);
  const version = await tx.laborPackageVersion.create({
    data: {
      tenant_id: ctx.tenantId,
      package_id: pkg.id,
      version: Number(payload.version),
      ...versionData(payload),
    },
  });
  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.LABOR_PACKAGE,
    ctx.job.source_system,
    externalId,
    version.id,
    ctx.job.id,
  );
  await recordImportRowEntityId(
    tx,
    ctx.tenantId,
    ctx.job.id,
    rowNo,
    version.id,
  );
  await audit(
    tx,
    ctx,
    'LaborPackageVersion',
    version.id,
    AuditLogAction.CREATE,
    null,
    {
      code: pkg.code,
      version: version.version,
    },
  );
}

async function updateVersion(
  tx: Prisma.TransactionClient,
  ctx: LaborPackageApplyContext,
  row: ImportApplyRow,
  externalId: string,
  payload: Payload,
  options: ImportJobOptions,
) {
  const existing = row.entity_id
    ? await tx.laborPackageVersion.findFirst({
        where: { tenant_id: ctx.tenantId, id: row.entity_id },
        include: { package: true },
      })
    : null;
  if (!existing) {
    throw new ApplyRowStaleError();
  }
  const before = {
    valid_from: existing.valid_from.toISOString().slice(0, 10),
    fixed_price_net: existing.fixed_price_net?.toFixed(2) ?? null,
  };
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    before,
  );
  await tx.laborPackageVersion.update({
    where: { id: existing.id },
    data: versionData(payload),
  });
  const packageData = assignImportUpdateFields(
    { name: existing.package.name, description: existing.package.description },
    [
      ['name', payload.name],
      ['description', payload.description],
      ['is_active', payload.is_active],
    ],
    options,
  );
  await tx.laborPackage.update({
    where: { id: existing.package_id },
    data: packageData,
  });
  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.LABOR_PACKAGE,
    ctx.job.source_system,
    externalId,
    existing.id,
    ctx.job.id,
  );
  await audit(
    tx,
    ctx,
    'LaborPackageVersion',
    existing.id,
    AuditLogAction.UPDATE,
    before,
    {
      valid_from: String(payload.valid_from),
      fixed_price_net: num(payload.fixed_price_net),
    },
  );
}

function itemData(payload: Payload) {
  const price = num(payload.unit_price);
  return {
    type: String(payload.type) as LaborPackageItemType,
    description: str(payload.description),
    labor_operation_id: str(payload.labor_operation_id),
    catalog_item_id: str(payload.catalog_item_id),
    quantity: new Prisma.Decimal(Number(payload.quantity)),
    unit_price: price === null ? null : new Prisma.Decimal(price),
    sort_order: Number(payload.line_no),
  };
}

async function createItem(
  tx: Prisma.TransactionClient,
  ctx: LaborPackageApplyContext,
  rowNo: number,
  externalId: string,
  payload: Payload,
) {
  const item = await tx.laborPackageItem.create({
    data: {
      tenant_id: ctx.tenantId,
      version_id: String(payload.version_id),
      ...itemData(payload),
    },
  });
  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.LABOR_PACKAGE,
    ctx.job.source_system,
    `item:${externalId}`,
    item.id,
    ctx.job.id,
  );
  await recordImportRowEntityId(tx, ctx.tenantId, ctx.job.id, rowNo, item.id);
  await audit(
    tx,
    ctx,
    'LaborPackageItem',
    item.id,
    AuditLogAction.CREATE,
    null,
    {
      type: item.type,
      line_no: item.sort_order,
    },
  );
}

async function updateItem(
  tx: Prisma.TransactionClient,
  ctx: LaborPackageApplyContext,
  row: ImportApplyRow,
  externalId: string,
  payload: Payload,
) {
  const existing = row.entity_id
    ? await tx.laborPackageItem.findFirst({
        where: { tenant_id: ctx.tenantId, id: row.entity_id },
      })
    : null;
  if (!existing) {
    throw new ApplyRowStaleError();
  }
  const before = {
    type: existing.type,
    quantity: existing.quantity.toFixed(3),
  };
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    before,
  );
  await tx.laborPackageItem.update({
    where: { id: existing.id },
    data: itemData(payload),
  });
  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.LABOR_PACKAGE,
    ctx.job.source_system,
    `item:${externalId}`,
    existing.id,
    ctx.job.id,
  );
  await audit(
    tx,
    ctx,
    'LaborPackageItem',
    existing.id,
    AuditLogAction.UPDATE,
    before,
    {
      type: String(payload.type),
      quantity: Number(payload.quantity),
    },
  );
}

/** Writes one planned package version or package item row. Nothing is deleted by an import. */
export async function applyLaborPackageImportRow(
  tx: Prisma.TransactionClient,
  ctx: LaborPackageApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as Payload;
  const externalId = resolveImportExternalId(payload, row.external_id);
  const options = (ctx.job.options_json ?? {}) as ImportJobOptions;
  const isItem = payload.kind === 'ITEM';
  if (row.action === ImportRowAction.CREATE) {
    await (isItem
      ? createItem(tx, ctx, row.row_no, externalId, payload)
      : createVersion(tx, ctx, row.row_no, externalId, payload));
  } else if (row.action === ImportRowAction.UPDATE) {
    await (isItem
      ? updateItem(tx, ctx, row, externalId, payload)
      : updateVersion(tx, ctx, row, externalId, payload, options));
  }
}
