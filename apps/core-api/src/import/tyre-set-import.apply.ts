import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
  TyreRimType,
  TyreSeason,
  TyreSetEventType,
  TyreSetStatus,
} from '@prisma/client';
import { lockActiveSiteForLocationWrites } from '../inventory/location-deletion.helpers.js';
import { importBaselineNote } from '../tyre-storage/tyre-set-event.helpers.js';
import { allocateTyreSetNumber } from '../tyre-storage/tyre-set-number.js';
import { dateToDay, dayToDate } from '../vehicle/vehicle-party-date.util.js';
import {
  ApplyRowStaleError,
  resolveImportExternalId,
} from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { createExternalMapping } from './import-external-id.store.js';
import { recordImportRowEntityId } from './import-row-snapshot.util.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';

export type TyreSetApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

type TyreSetPayload = {
  external_id: string;
  customer_id: string;
  vehicle_id: string | null;
  site_id: string;
  location_id: string | null;
  bin_label: string | null;
  label: string;
  season: TyreSeason;
  tyre_count: number;
  rim_type: TyreRimType;
  brand: string | null;
  model: string | null;
  dimension: string | null;
  dot_codes: string[];
  tread_depth_mm_json: Record<string, number> | null;
  positions_json: Record<string, unknown> | null;
  condition_notes: string | null;
  status: TyreSetStatus;
  stored_since: string | null;
  last_change_on: string | null;
  planned_swap_on: string | null;
};

async function assertVehicleAndLocationInTenant(
  tx: Prisma.TransactionClient,
  tenantId: string,
  payload: TyreSetPayload,
): Promise<void> {
  if (payload.vehicle_id) {
    const vehicle = await tx.vehicle.findFirst({
      where: { id: payload.vehicle_id, tenant_id: tenantId },
      select: { id: true, customer_id: true },
    });
    const ownsVehicle =
      vehicle &&
      (vehicle.customer_id === null ||
        vehicle.customer_id === payload.customer_id);
    if (!ownsVehicle) throw new ApplyRowStaleError();
  }
  if (payload.location_id) {
    const location = await tx.storageLocation.findFirst({
      where: {
        id: payload.location_id,
        tenant_id: tenantId,
        site_id: payload.site_id,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!location) throw new ApplyRowStaleError();
  }
}

async function assertReferencesInTenant(
  tx: Prisma.TransactionClient,
  tenantId: string,
  payload: TyreSetPayload,
): Promise<void> {
  // Site-row lock first (ADR-0022): serializes with site deactivation and bin deletion.
  await lockActiveSiteForLocationWrites(tx, {
    tenantId,
    siteId: payload.site_id,
  });
  const [customer, site] = await Promise.all([
    tx.customer.findFirst({
      where: { id: payload.customer_id, tenant_id: tenantId },
      select: { id: true },
    }),
    tx.site.findFirst({
      where: { id: payload.site_id, tenant_id: tenantId, is_active: true },
      select: { id: true },
    }),
  ]);
  if (!customer || !site) throw new ApplyRowStaleError();
  await assertVehicleAndLocationInTenant(tx, tenantId, payload);
}

/** Writes one tyre set row, its initial migrated TyreSetEvent, and ExternalIdMapping. */
export async function applyTyreSetImportRow(
  tx: Prisma.TransactionClient,
  ctx: TyreSetApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  if (row.action !== ImportRowAction.CREATE) {
    return;
  }

  const raw = row.normalized_json as Record<string, unknown>;
  const externalId = resolveImportExternalId(raw, row.external_id);
  const payload = raw as unknown as TyreSetPayload;

  await assertReferencesInTenant(tx, ctx.tenantId, payload);

  const storedSinceDate = dayToDate(payload.stored_since);
  const lastChangeDate = dayToDate(payload.last_change_on);
  const plannedSwapDate = dayToDate(payload.planned_swap_on);

  const created = await tx.tyreSet.create({
    data: {
      tenant_id: ctx.tenantId,
      number: await allocateTyreSetNumber(tx, ctx.tenantId),
      customer_id: payload.customer_id,
      vehicle_id: payload.vehicle_id,
      site_id: payload.site_id,
      location_id: payload.location_id,
      bin_label: payload.bin_label,
      label: payload.label,
      season: payload.season,
      tyre_count: payload.tyre_count,
      rim_type: payload.rim_type,
      brand: payload.brand,
      model: payload.model,
      dimension: payload.dimension,
      dot_codes: payload.dot_codes ?? [],
      tread_depth_mm_json:
        payload.tread_depth_mm_json === null
          ? Prisma.JsonNull
          : (payload.tread_depth_mm_json as Prisma.InputJsonValue),
      positions_json:
        payload.positions_json === null
          ? Prisma.JsonNull
          : (payload.positions_json as Prisma.InputJsonValue),
      condition_notes: payload.condition_notes,
      status: payload.status,
      stored_since: storedSinceDate,
      last_change_on: lastChangeDate,
      planned_swap_on: plannedSwapDate,
      created_by_user_id: ctx.actorUserId || null,
    },
  });

  await tx.tyreSetEvent.create({
    data: {
      tenant_id: ctx.tenantId,
      tyre_set_id: created.id,
      event_type: TyreSetEventType.IMPORT_BASELINE,
      occurred_at: new Date(),
      to_location_id: payload.location_id,
      note: importBaselineNote(payload.status),
      created_by_user_id: ctx.actorUserId || null,
    },
  });

  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.TYRE_SET,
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
    'TyreSet',
    created.id,
    AuditLogAction.CREATE,
    null,
    {
      customer_id: created.customer_id,
      vehicle_id: created.vehicle_id,
      site_id: created.site_id,
      location_id: created.location_id,
      status: created.status,
      stored_since: dateToDay(created.stored_since),
      last_change_on: dateToDay(created.last_change_on),
      planned_swap_on: dateToDay(created.planned_swap_on),
    },
  );
}
