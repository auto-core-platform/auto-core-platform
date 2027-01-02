import { withPlateNormalized } from '../vehicle/vehicle-plate.util.js';
import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
  VehicleRecordSource,
} from '@prisma/client';
import {
  partyWriteContext,
  setOwnerInTx,
} from '../vehicle/vehicle-party.writer.js';
import {
  ApplyRowStaleError,
  resolveImportExternalId,
} from './import-apply.errors.js';
import { pickVehicleImportAuditSnapshot } from './vehicle-import-audit.snapshot.js';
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
import {
  mergeCustomFieldValuesForUpdate,
  pickIncomingCustomFields,
} from './import-custom-fields.util.js';
import type { ImportJobOptions } from './import.types.js';
import { resolveVehicleMakeBrandId } from '../vehicle/vehicle-make-brand.js';
import { toImportFirstRegistrationDate } from './vehicle-import-apply-fields.js';
import {
  knownVehicleYear,
  UNKNOWN_VEHICLE_YEAR,
} from '../vehicle/vehicle-incomplete.util.js';

export type VehicleApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

const makeBrandCache = new WeakMap<
  ImportApplyJob,
  Map<string, Promise<number | null>>
>();

/** AUT-2148: brand-master link for an imported make, looked up once per make and apply job. */
function resolveImportMakeBrandId(
  tx: Prisma.TransactionClient,
  ctx: VehicleApplyContext,
  make: string,
): Promise<number | null> {
  let perJob = makeBrandCache.get(ctx.job);
  if (!perJob) {
    perJob = new Map();
    makeBrandCache.set(ctx.job, perJob);
  }
  let brandId = perJob.get(make);
  if (!brandId) {
    brandId = resolveVehicleMakeBrandId(tx, ctx.tenantId, make);
    perJob.set(make, brandId);
  }
  return brandId;
}

type VehicleSnapshotFields = {
  make: string;
  model: string;
  year: number;
  vin: string | null;
  plate: string | null;
  mileage: number | null;
  color: string | null;
  key_number: string | null;
  customer_id: string | null;
  first_registration_date: Date | null;
};

export function buildVehicleUpdateData(
  existing: VehicleSnapshotFields,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Prisma.VehicleUncheckedUpdateInput {
  return assignImportUpdateFields(
    // A stored unknown year is empty, not a value that "fill empty only" keeps.
    { ...existing, year: knownVehicleYear(existing.year) },
    [
      ['make', payload.make],
      ['model', payload.model],
      ['year', payload.year],
      ['vin', payload.vin],
      ['plate', payload.plate],
      ['mileage', payload.mileage],
      ['color', payload.color],
      ['key_number', payload.key_number],
      [
        'first_registration_date',
        toImportFirstRegistrationDate(payload.first_registration_date),
      ],
    ],
    options,
  );
}

async function createVehicle(
  tx: Prisma.TransactionClient,
  ctx: VehicleApplyContext,
  rowNo: number,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const registrationDate = Object.hasOwn(payload, 'first_registration_date')
    ? toImportFirstRegistrationDate(payload.first_registration_date)
    : undefined;
  const createCf = pickIncomingCustomFields(payload);
  const created = await tx.vehicle.create({
    data: withPlateNormalized({
      tenant_id: ctx.tenantId,
      make: String(payload.make),
      make_brand_id: await resolveImportMakeBrandId(
        tx,
        ctx,
        String(payload.make),
      ),
      model: String(payload.model),
      year: (payload.year as number | null) ?? UNKNOWN_VEHICLE_YEAR,
      vin: payload.vin as string | null,
      plate: payload.plate as string | null,
      mileage: payload.mileage as number | null,
      color: payload.color as string | null,
      key_number: payload.key_number as string | null,
      ...(registrationDate !== undefined
        ? { first_registration_date: registrationDate ?? null }
        : {}),
      ...(createCf ? { custom_fields: createCf as Prisma.InputJsonValue } : {}),
    }),
  });
  const customerId = (payload.customer_id as string | null | undefined) ?? null;
  if (customerId) {
    await setOwnerInTx(
      tx,
      partyWriteContext(ctx.tenantId),
      created.id,
      customerId,
      VehicleRecordSource.LEGACY_IMPORT,
    );
  }
  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.VEHICLE,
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
    'Vehicle',
    created.id,
    AuditLogAction.CREATE,
    null,
    {
      ...pickVehicleImportAuditSnapshot({
        ...created,
        customer_id: customerId,
      }),
      ...(createCf ? { custom_fields: created.custom_fields ?? createCf } : {}),
    },
  );
}

async function updateVehicle(
  tx: Prisma.TransactionClient,
  ctx: VehicleApplyContext,
  rowNo: number,
  entityId: string,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const before = await tx.vehicle.findFirst({
    where: { tenant_id: ctx.tenantId, id: entityId },
  });
  if (!before) {
    throw new ApplyRowStaleError();
  }
  const incomingCf = pickIncomingCustomFields(payload);
  const options = (ctx.job.options_json as ImportJobOptions) ?? {};
  const beforeSnapshot = {
    ...pickVehicleImportAuditSnapshot(before),
    first_registration_date: before.first_registration_date
      ? before.first_registration_date.toISOString().slice(0, 10)
      : null,
    ...(incomingCf ? { custom_fields: before.custom_fields } : {}),
  };
  const updateData = buildVehicleUpdateData(before, payload, options);
  if (typeof updateData.make === 'string') {
    updateData.make_brand_id = await resolveImportMakeBrandId(
      tx,
      ctx,
      updateData.make,
    );
  }
  if (incomingCf) {
    updateData.custom_fields = mergeCustomFieldValuesForUpdate(
      before.custom_fields,
      incomingCf,
      options.fill_empty_only === true,
    ) as Prisma.InputJsonValue;
  }
  const after = await tx.vehicle.update({
    where: { id: entityId },
    data: withPlateNormalized(updateData),
  });
  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.VEHICLE,
    ctx.job.source_system,
    externalId,
    after.id,
    ctx.job.id,
  );
  await recordImportRowBeforeSnapshot(
    tx,
    ctx.tenantId,
    ctx.job.id,
    rowNo,
    beforeSnapshot,
  );
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    'Vehicle',
    after.id,
    AuditLogAction.UPDATE,
    {
      ...pickVehicleImportAuditSnapshot(before),
      ...(incomingCf ? { custom_fields: before.custom_fields } : {}),
    },
    {
      ...pickVehicleImportAuditSnapshot(after),
      ...(incomingCf ? { custom_fields: after.custom_fields } : {}),
    },
  );
}

/** Writes one planned vehicle row. CREATE adds a vehicle, UPDATE changes an existing one. */
export async function applyVehicleImportRow(
  tx: Prisma.TransactionClient,
  ctx: VehicleApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as Record<string, unknown>;
  const externalId = resolveImportExternalId(payload, row.external_id);
  delete payload.external_id;
  delete payload.owner_external_id_provided;

  if (row.action === ImportRowAction.CREATE) {
    await createVehicle(tx, ctx, row.row_no, externalId, payload);
    return;
  }
  if (row.action === ImportRowAction.UPDATE && row.entity_id) {
    await updateVehicle(
      tx,
      ctx,
      row.row_no,
      row.entity_id,
      externalId,
      payload,
    );
  }
}
