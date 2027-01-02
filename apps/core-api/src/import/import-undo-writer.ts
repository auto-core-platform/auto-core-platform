import { asPlainRecord } from '../custom-fields/custom-fields.validation.js';
import { applyOwnerChange } from '../vehicle/vehicle-owner-change.js';
import { BadRequestException } from '@nestjs/common';
import { VehiclePartyRole, VehicleRecordSource } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { withPhoneDigits } from '../customer/customer-phone.util.js';
import { lockedPreferredPhoneColumns } from '../customer/customer-phones.js';
import { CUSTOMER_CREATE_IDEMPOTENCY_SCOPE } from '../customer/customer-create-idempotency.service.js';

function parseDateOrNull(value: unknown): Date | null {
  return value ? new Date(value as string) : null;
}

type EntityRestorer = (
  tx: Prisma.TransactionClient,
  tenantId: string,
  entityId: string,
  snapshot: Record<string, unknown>,
) => Promise<unknown>;

/**
 * A snapshot from before AUT-4905 knows only `phone`. The list of today stays then, without the same number twice
 * and without the kind of another number.
 */
async function customerRestoreData(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
  snapshot: Record<string, unknown>,
): Promise<Prisma.CustomerUpdateManyMutationInput> {
  const { phone, ...rest } = snapshot;
  if (phone === undefined || snapshot.further_phones !== undefined) {
    return withPhoneDigits(snapshot);
  }
  return {
    ...rest,
    ...(await lockedPreferredPhoneColumns(
      tx,
      tenantId,
      customerId,
      typeof phone === 'string' ? phone : null,
    )),
  };
}

/**
 * AUT-4283: the only restore that writes a vehicle's main contact directly, so it counts the change of
 * owner itself. Restored custom field values belong to the restored owner and stay.
 */
async function restoreVehicle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  data: Record<string, unknown>,
) {
  const where = { tenant_id: tenantId, id };
  const writesContact = data.customer_id !== undefined;
  // Locks the row, so the contact read here is the one the restore replaces.
  if (writesContact) {
    await tx.vehicle.updateMany({ where, data: { updatedAt: new Date() } });
  }
  const current = writesContact
    ? await tx.vehicle.findFirst({ where, select: { customer_id: true } })
    : null;
  const result = await tx.vehicle.updateMany({
    where,
    data: {
      ...data,
      first_registration_date: parseDateOrNull(data.first_registration_date),
    },
  });
  if (result.count > 0 && writesContact) {
    await applyOwnerChange(tx, {
      tenantId,
      vehicleId: id,
      previousCustomerId: current?.customer_id ?? null,
      nextCustomerId: data.customer_id as string | null,
      keepKeys: Object.keys(asPlainRecord(data.custom_fields)),
    });
  }
  return result;
}

const ENTITY_RESTORERS: Record<string, EntityRestorer> = {
  CUSTOMER: async (tx, tenantId, id, snapshot) => {
    const data = await customerRestoreData(tx, tenantId, id, snapshot);
    return tx.customer.updateMany({
      where: { tenant_id: tenantId, id },
      data,
    });
  },
  VEHICLE: restoreVehicle,
  LABOR_OPERATION: (tx, tenantId, id, data) =>
    tx.laborOperation.updateMany({
      where: { tenant_id: tenantId, id },
      data,
    }),
  VEHICLE_PARTY: (tx, tenantId, id, data) =>
    tx.vehicleParty.updateMany({
      where: { tenant_id: tenantId, id },
      data: {
        ...data,
        valid_from: parseDateOrNull(data.valid_from),
        valid_to: parseDateOrNull(data.valid_to),
      },
    }),
  VEHICLE_NOTICE: (tx, tenantId, id, data) =>
    tx.vehicleNotice.updateMany({
      where: { tenant_id: tenantId, id },
      data: {
        ...data,
        due_date: parseDateOrNull(data.due_date),
        resolved_at: parseDateOrNull(data.resolved_at),
      },
    }),
};

export function isRestorableEntityType(entityType: string): boolean {
  return Boolean(ENTITY_RESTORERS[entityType]);
}

/** Reverts an UPDATE row to its before snapshot. */
export async function restoreUpdatedEntity(
  tx: Prisma.TransactionClient,
  tenantId: string,
  entityType: string,
  entityId: string,
  snapshot: Record<string, unknown>,
): Promise<void> {
  const restorer = ENTITY_RESTORERS[entityType];
  if (!restorer) {
    return;
  }
  await restorer(tx, tenantId, entityId, snapshot);
}

/**
 * Successor links and labor package lines to a part the undo removes are cleared here; their foreign
 * keys refuse the delete otherwise (AUT-3143). `updatedAt` stays, so a replaced part of the same
 * import does not read as modified by the user.
 */
async function unlinkCatalogItemReferences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string,
): Promise<void> {
  const replaced = await tx.catalogItem.findMany({
    where: { tenant_id: tenantId, superseded_by_id: itemId },
    select: { id: true, updatedAt: true },
  });
  for (const { id, updatedAt } of replaced) {
    await tx.catalogItem.updateMany({
      where: { id, tenant_id: tenantId },
      data: { superseded_by_id: null, updatedAt },
    });
  }
  await tx.laborPackageItem.updateMany({
    where: { tenant_id: tenantId, catalog_item_id: itemId },
    data: { catalog_item_id: null },
  });
}

/** Removes a CREATE row: the entity itself plus the rows the import created around it. */
export async function deleteCreatedEntity(
  tx: Prisma.TransactionClient,
  tenantId: string,
  entityType: string,
  entityId: string,
  jobId: string,
): Promise<void> {
  await tx.externalIdMapping.deleteMany({
    where: {
      tenant_id: tenantId,
      first_seen_import_job_id: jobId,
      entity_id: entityId,
    },
  });

  switch (entityType) {
    case 'CUSTOMER':
      await tx.customerConsentUnsubscribeToken.deleteMany({
        where: { tenant_id: tenantId, customer_id: entityId },
      });
      await tx.customerCommunicationState.deleteMany({
        where: { tenant_id: tenantId, customer_id: entityId },
      });
      await tx.customerDunningBlock.deleteMany({
        where: { tenant_id: tenantId, customer_id: entityId },
      });
      await tx.httpIdempotencyKey.deleteMany({
        where: {
          tenant_id: tenantId,
          scope: CUSTOMER_CREATE_IDEMPOTENCY_SCOPE,
          resource_id: entityId,
        },
      });
      await tx.customer.deleteMany({
        where: { tenant_id: tenantId, id: entityId },
      });
      return;
    case 'VEHICLE':
      // The guard only lets an untouched imported holder through. The filter keeps any other
      // party, whose foreign key then stops the vehicle delete.
      await tx.vehicleParty.deleteMany({
        where: {
          tenant_id: tenantId,
          vehicle_id: entityId,
          role: VehiclePartyRole.OWNER,
          source: VehicleRecordSource.LEGACY_IMPORT,
        },
      });
      await tx.vehicle.deleteMany({
        where: { tenant_id: tenantId, id: entityId },
      });
      return;
    case 'LABOR_OPERATION':
      await tx.laborOperation.deleteMany({
        where: { tenant_id: tenantId, id: entityId },
      });
      return;
    case 'CATALOG_ITEM':
      await tx.catalogPriceHistory.deleteMany({
        where: { tenant_id: tenantId, catalog_item_id: entityId },
      });
      await tx.vendorArticle.deleteMany({
        where: { tenant_id: tenantId, catalog_item_id: entityId },
      });
      await unlinkCatalogItemReferences(tx, tenantId, entityId);
      await tx.catalogItem.deleteMany({
        where: { tenant_id: tenantId, id: entityId },
      });
      return;
    case 'VEHICLE_PARTY':
      await tx.vehicleParty.deleteMany({
        where: { tenant_id: tenantId, id: entityId },
      });
      return;
    case 'VEHICLE_NOTICE':
      await tx.vehicleNotice.deleteMany({
        where: { tenant_id: tenantId, id: entityId },
      });
      return;
    default:
      throw new BadRequestException(
        `Unsupported entity type for delete: ${entityType}`,
      );
  }
}
