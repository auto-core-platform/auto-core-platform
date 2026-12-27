import { loadTaxRateResolver } from '../margin-rule/margin-tax-rate.js';
import { grossFromNet } from '../margin-rule/vat-price.js';
import { assertUnitChangeAllowed } from '../inventory/catalog-item-unit-lock.js';
import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
} from '@prisma/client';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import { resolveRevenueGroupId } from '../inventory/default-revenue-group.js';
import type { PrismaService } from '../prisma/prisma.service.js';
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
import { isSameImportUnit } from './import-german-values.js';
import { assignImportUpdateFields } from './import-update-data.util.js';
import type { ImportJobOptions } from './import.types.js';
import { writeSupplierLink } from './supplier-link.js';

export type PartApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

export function buildCoreSpecs(
  existingSpecs: Prisma.JsonValue | null | undefined,
  payload: Record<string, unknown>,
  fillEmptyOnly: boolean,
): Prisma.InputJsonValue | undefined {
  const isCore = payload.is_core_part === true;
  const charge =
    typeof payload.core_charge_net === 'number' ? payload.core_charge_net : 0;
  const isObject =
    Boolean(existingSpecs) &&
    typeof existingSpecs === 'object' &&
    !Array.isArray(existingSpecs);
  const base = isObject
    ? { ...(existingSpecs as Record<string, unknown>) }
    : {};
  const hasExistingCore = base.is_core_part !== undefined;

  if (
    (!isCore && charge <= 0 && !hasExistingCore) ||
    (fillEmptyOnly && hasExistingCore)
  ) {
    return undefined;
  }
  return {
    ...base,
    is_core_part: isCore,
    core_charge_net: charge,
  };
}

async function upsertOptionalVendorArticle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  catalogItemId: string,
  payload: Record<string, unknown>,
  revenueGroupId: number | null,
): Promise<void> {
  const vendorId =
    typeof payload.vendor_id === 'string' && payload.vendor_id
      ? payload.vendor_id
      : null;
  const vendorPartNo =
    typeof payload.vendor_part_no === 'string' && payload.vendor_part_no
      ? payload.vendor_part_no
      : null;
  if (!vendorId || !vendorPartNo) {
    return;
  }

  const lastCost =
    typeof payload.cost_price === 'number' ? payload.cost_price : null;
  // The offer's UVP includes VAT; the part price of the file is net.
  const lastRrp =
    typeof payload.retail_price === 'number'
      ? grossFromNet(
          payload.retail_price,
          (await loadTaxRateResolver(tx, tenantId))(revenueGroupId),
        )
      : null;

  await linkPartToSupplier(tx, {
    tenant_id: tenantId,
    vendor_id: vendorId,
    vendor_article_no: vendorPartNo,
    catalogItemId,
    last_cost: lastCost,
    last_rrp: lastRrp,
  });
}

/** The supplier's number is keyed by the part's brand. */
async function linkPartToSupplier(
  tx: Prisma.TransactionClient,
  {
    catalogItemId,
    ...link
  }: Omit<Parameters<typeof writeSupplierLink>[1], 'target'> & {
    catalogItemId: string;
  },
): Promise<void> {
  const part = await tx.catalogItem.findFirst({
    where: { tenant_id: link.tenant_id, id: catalogItemId },
    select: { brand_id: true },
  });
  await writeSupplierLink(tx, {
    ...link,
    target: { id: catalogItemId, brandId: part?.brand_id ?? null },
  });
}

function pickPartAuditSnapshot(item: {
  sku: string;
  name: string;
  unit: string;
  cost_price: Prisma.Decimal | number | null;
  retail_price: Prisma.Decimal | number;
  ean: string | null;
  brand_id: number | null;
  revenue_group_id: number | null;
}): Record<string, unknown> {
  return {
    sku: item.sku,
    name: item.name,
    unit: item.unit,
    cost_price: item.cost_price != null ? Number(item.cost_price) : null,
    retail_price: Number(item.retail_price),
    ean: item.ean,
    brand_id: item.brand_id,
    revenue_group_id: item.revenue_group_id,
  };
}

async function createPart(
  tx: Prisma.TransactionClient,
  ctx: PartApplyContext,
  rowNo: number,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const specs = buildCoreSpecs(null, payload, false);
  const revenueGroupId = await resolveRevenueGroupId(
    tx,
    ctx.tenantId,
    payload.revenue_group_id as number | null,
  );
  const created = await tx.catalogItem.create({
    data: {
      tenant_id: ctx.tenantId,
      sku: String(payload.sku),
      name: String(payload.name),
      unit: String(payload.unit),
      cost_price:
        typeof payload.cost_price === 'number' ? payload.cost_price : null,
      retail_price: Number(payload.retail_price),
      ean: (payload.ean as string | null) ?? null,
      brand_id: (payload.brand_id as number | null) ?? null,
      revenue_group_id: revenueGroupId,
      source_system: ctx.job.source_system,
      external_article_id: externalId,
      ...(specs ? { specs } : {}),
    },
  });

  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.PART,
    ctx.job.source_system,
    externalId,
    created.id,
    ctx.job.id,
  );
  await upsertOptionalVendorArticle(
    tx,
    ctx.tenantId,
    created.id,
    payload,
    revenueGroupId,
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
    'CatalogItem',
    created.id,
    AuditLogAction.CREATE,
    null,
    pickPartAuditSnapshot(created),
  );
}

async function updatePart(
  tx: Prisma.TransactionClient,
  ctx: PartApplyContext,
  row: ImportApplyRow,
  externalId: string,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Promise<void> {
  if (!row.entity_id) {
    throw new ApplyRowStaleError();
  }
  const existing = await tx.catalogItem.findFirst({
    where: { tenant_id: ctx.tenantId, id: row.entity_id },
  });
  if (!existing) {
    throw new ApplyRowStaleError();
  }

  const beforeSnapshot = pickPartAuditSnapshot(existing);
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    beforeSnapshot as Prisma.InputJsonValue,
  );

  const data: Prisma.CatalogItemUpdateInput = assignImportUpdateFields(
    {
      sku: existing.sku,
      name: existing.name,
      unit: existing.unit,
      cost_price:
        existing.cost_price != null ? Number(existing.cost_price) : null,
      retail_price: Number(existing.retail_price),
      ean: existing.ean,
      brand_id: existing.brand_id,
      revenue_group_id: existing.revenue_group_id,
    },
    [
      ['name', payload.name],
      ['unit', payload.unit],
      ['cost_price', payload.cost_price],
      ['retail_price', payload.retail_price],
      ['ean', payload.ean],
      ['brand_id', payload.brand_id],
      ['revenue_group_id', payload.revenue_group_id],
    ],
    options,
  );

  // The stored spelling of the same unit stays, so it never meets the unit lock.
  if (
    typeof data.unit === 'string' &&
    isSameImportUnit(existing.unit, data.unit)
  ) {
    delete data.unit;
  }

  // Only a unit the import would really write counts (fill_empty_only keeps a filled unit).
  await assertUnitChangeAllowed(
    tx,
    ctx.tenantId,
    existing.id,
    existing.unit,
    typeof data.unit === 'string' ? data.unit : undefined,
  );

  const specs = buildCoreSpecs(
    existing.specs,
    payload,
    options.fill_empty_only === true,
  );
  if (specs) {
    data.specs = specs;
  }

  const updated = await tx.catalogItem.update({
    where: { id: existing.id },
    data,
  });

  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.PART,
    ctx.job.source_system,
    externalId,
    updated.id,
    ctx.job.id,
  );
  await upsertOptionalVendorArticle(
    tx,
    ctx.tenantId,
    updated.id,
    payload,
    updated.revenue_group_id,
  );
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    'CatalogItem',
    updated.id,
    AuditLogAction.UPDATE,
    beforeSnapshot,
    pickPartAuditSnapshot(updated),
  );
}

export async function applyPartImportRow(
  tx: Prisma.TransactionClient,
  ctx: PartApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as Record<string, unknown>;
  const externalId = resolveImportExternalId(payload, row.external_id);
  const options = (ctx.job.options_json ?? {}) as ImportJobOptions;

  if (row.action === ImportRowAction.CREATE) {
    await createPart(tx, ctx, row.row_no, externalId, payload);
    return;
  }
  if (row.action === ImportRowAction.UPDATE) {
    await updatePart(tx, ctx, row, externalId, payload, options);
  }
}

/** Second pass: links superseded_by_id across imported/existing parts in the tenant. */
export async function resolvePartSupersessions(
  prisma: PrismaService,
  tenantId: string,
  sourceSystem: string,
  rows: ImportApplyRow[],
): Promise<void> {
  const edges: Array<{ sourceExtId: string; targetExtId: string }> = [];
  for (const row of rows) {
    if (
      row.action !== ImportRowAction.CREATE &&
      row.action !== ImportRowAction.UPDATE
    ) {
      continue;
    }
    const payload = row.normalized_json as Record<string, unknown> | null;
    const targetExtId =
      typeof payload?.superseded_by_external_id === 'string' &&
      payload.superseded_by_external_id
        ? payload.superseded_by_external_id
        : null;
    if (!targetExtId) continue;
    const sourceExtId = resolveImportExternalId(payload ?? {}, row.external_id);
    edges.push({ sourceExtId, targetExtId });
  }
  if (edges.length === 0) {
    return;
  }

  const allExtIds = [
    ...new Set(edges.flatMap((e) => [e.sourceExtId, e.targetExtId])),
  ];
  const mappings = await prisma.externalIdMapping.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: ImportEntityType.PART,
      source_system: sourceSystem,
      external_id: { in: allExtIds },
    },
    select: { external_id: true, entity_id: true },
  });
  const idByExt = new Map(mappings.map((m) => [m.external_id, m.entity_id]));

  const resolvedEdges = edges
    .map((edge) => {
      const sourceId = idByExt.get(edge.sourceExtId);
      const targetId = idByExt.get(edge.targetExtId);
      if (!sourceId || !targetId || sourceId === targetId) {
        return null;
      }
      return { sourceId, targetId };
    })
    .filter(
      (item): item is { sourceId: string; targetId: string } => item !== null,
    );

  if (resolvedEdges.length === 0) {
    return;
  }

  await prisma.$transaction(async (tx) => {
    await chunkedPromiseAll(
      resolvedEdges,
      (edge) =>
        tx.catalogItem.updateMany({
          where: { tenant_id: tenantId, id: edge.sourceId },
          data: { superseded_by_id: edge.targetId },
        }),
      25,
    );
  });
}
