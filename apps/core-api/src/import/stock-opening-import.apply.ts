import {
  AuditLogAction,
  ImportEntityType,
  LocationType,
  Prisma,
  TransactionType,
} from '@prisma/client';
import { lockActiveSiteForLocationWrites } from '../inventory/location-deletion.helpers.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import {
  ApplyRowStaleError,
  ImportRowDomainError,
} from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { upsertExternalMapping } from './import-external-id.store.js';
import { recordImportRowEntityId } from './import-row-snapshot.util.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import {
  otherDateIssue,
  stateKey,
  stockOpeningReference,
} from './stock-opening-import.logic.js';
import {
  findOtherOpeningDates,
  OTHER_DATE_POSTING_SELECT,
  otherDateLedgerFilter,
} from './stock-opening-other-date.js';

import Decimal = Prisma.Decimal;

export type StockOpeningApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
  ledger: LedgerService;
};

type StockOpeningPayload = {
  part_id: string;
  site_id: string;
  location_id: string | null;
  location_code: string;
  create_bin: boolean;
  cutover_date: string;
  unit_cost: string;
  existing_quantity: string;
  delta: string;
};

async function createBin(
  tx: Prisma.TransactionClient,
  ctx: StockOpeningApplyContext,
  payload: StockOpeningPayload,
): Promise<string> {
  const site = await tx.site.findFirst({
    where: {
      id: payload.site_id,
      tenant_id: ctx.tenantId,
      is_active: true,
    },
    select: { id: true },
  });
  if (!site) {
    throw new ApplyRowStaleError();
  }
  const scope = { tenant_id: ctx.tenantId, site_id: site.id };
  const existing = await tx.storageLocation.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      site_id: site.id,
      code: payload.location_code,
    },
    select: { id: true, deletedAt: true, type: true },
  });
  if (existing) {
    if (existing.deletedAt !== null || existing.type !== LocationType.bin) {
      throw new ApplyRowStaleError();
    }
    return existing.id;
  }
  const created = await tx.storageLocation.create({
    data: {
      ...scope,
      code: payload.location_code,
      name: payload.location_code,
      type: LocationType.bin,
    },
  });
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    'StorageLocation',
    created.id,
    AuditLogAction.CREATE,
    null,
    { code: created.code, name: created.name, type: created.type },
  );
  return created.id;
}

/** An opening of another cutover date may have been booked since the dry run. */
async function assertNoOtherDateOpening(
  tx: Prisma.TransactionClient,
  ctx: StockOpeningApplyContext,
  payload: StockOpeningPayload,
  locationId: string,
): Promise<void> {
  const postings = await tx.inventoryTransaction.findMany({
    where: {
      tenant_id: ctx.tenantId,
      site_id: payload.site_id,
      item_id: payload.part_id,
      location_id: locationId,
      OR: otherDateLedgerFilter(payload.cutover_date),
    },
    select: OTHER_DATE_POSTING_SELECT,
  });
  const date = findOtherOpeningDates(postings).get(
    stateKey(payload.part_id, locationId),
  );
  if (date !== undefined) {
    const { code, message, params } = otherDateIssue(date);
    throw new ImportRowDomainError(code, message, params);
  }
}

/** Re-reads the posted opening so a concurrent change turns the planned delta stale. */
async function assertOpeningUnchanged(
  tx: Prisma.TransactionClient,
  ctx: StockOpeningApplyContext,
  payload: StockOpeningPayload,
  locationId: string,
): Promise<void> {
  const where = {
    tenant_id: ctx.tenantId,
    item_id: payload.part_id,
    location_id: locationId,
  };
  const reference = stockOpeningReference(payload.cutover_date);
  const posted = await tx.inventoryTransaction.aggregate({
    where: {
      ...where,
      site_id: payload.site_id,
      type: TransactionType.INITIAL_BALANCE,
      reference_id: reference,
    },
    _sum: { quantity: true },
    _min: { seq: true },
  });
  const current = posted._sum.quantity ?? new Decimal(0);
  if (!current.equals(new Decimal(payload.existing_quantity))) {
    throw new ApplyRowStaleError();
  }
  if (!new Decimal(payload.delta).isZero() && posted._min.seq !== null) {
    await assertNoLaterMovement(tx, ctx, payload, locationId, posted._min.seq);
  }
}

/** A changed opening is refused once a non-opening movement follows the first opening posting. */
async function assertNoLaterMovement(
  tx: Prisma.TransactionClient,
  ctx: StockOpeningApplyContext,
  payload: StockOpeningPayload,
  locationId: string,
  firstOpeningSeq: bigint,
): Promise<void> {
  const later = await tx.inventoryTransaction.count({
    where: {
      tenant_id: ctx.tenantId,
      site_id: payload.site_id,
      item_id: payload.part_id,
      location_id: locationId,
      seq: { gt: firstOpeningSeq },
      NOT: {
        type: TransactionType.INITIAL_BALANCE,
        reference_id: { startsWith: 'migration-opening:' },
      },
    },
  });
  if (later > 0) {
    throw new ApplyRowStaleError();
  }
}

/** Posts one planned opening row through the ledger service; only the delta is written. */
export async function applyStockOpeningRow(
  tx: Prisma.TransactionClient,
  ctx: StockOpeningApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as unknown as StockOpeningPayload;
  await lockActiveSiteForLocationWrites(tx, {
    tenantId: ctx.tenantId,
    siteId: payload.site_id,
  });
  const locationId = payload.location_id ?? (await createBin(tx, ctx, payload));
  await assertNoOtherDateOpening(tx, ctx, payload, locationId);
  await assertOpeningUnchanged(tx, ctx, payload, locationId);

  const delta = new Decimal(payload.delta);
  if (!delta.isZero()) {
    await ctx.ledger.recordTransactions(
      [
        {
          itemId: payload.part_id,
          locationId,
          quantity: delta,
          type: TransactionType.INITIAL_BALANCE,
          referenceId: stockOpeningReference(payload.cutover_date),
          costBasis: new Decimal(payload.unit_cost),
          createdByUserId: ctx.actorUserId,
        },
      ],
      tx,
      { authorizedSiteIds: [payload.site_id] },
    );
  }
  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.STOCK_OPENING_BALANCE,
    ctx.job.source_system,
    `${payload.part_id}|${locationId}|${payload.cutover_date}`,
    locationId,
    ctx.job.id,
  );
  await recordImportRowEntityId(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    payload.part_id,
  );
}
