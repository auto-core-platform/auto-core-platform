import {
  AuditActorType,
  AuditLogAction,
  CustomFieldEntity,
  type Prisma,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { RESERVED_CUSTOM_FIELD_KEYS } from '../custom-fields/custom-fields.constants.js';
import { asPlainRecord } from '../custom-fields/custom-fields.validation.js';
import type { ClearedCustomFieldDto } from './dto/cleared-custom-field.dto.js';

export const VEHICLE_OWNER_CHANGE_SOURCE = 'vehicle.owner_change';

export type MainContactChange = {
  tenantId: string;
  vehicleId: string;
  /** The main contact before this transaction wrote anything. */
  previousCustomerId: string | null;
  nextCustomerId: string | null;
  /** Values of these keys already belong to the new owner. */
  keepKeys?: readonly string[];
  /** AUT-4284: receives the cleared fields, for the answer to the caller. */
  cleared?: ClearedCustomFieldDto[];
};

/**
 * AUT-4283 (ADR-0053): an existing main contact that is replaced or removed is a change of owner. A
 * printable field can hold a reference of the former owner, so its value is cleared, and the change is
 * counted also when there was none. The first owner and the same contact again are no change. Call
 * inside the transaction that holds the vehicle row lock. Runs with custom fields switched off too.
 */
export async function applyOwnerChange(
  tx: Prisma.TransactionClient,
  change: MainContactChange,
): Promise<void> {
  const { tenantId, vehicleId, previousCustomerId, nextCustomerId } = change;
  if (!previousCustomerId || previousCustomerId === nextCustomerId) return;

  const where = { id: vehicleId, tenant_id: tenantId };
  const printable = await tx.customFieldDefinition.findMany({
    where: {
      tenant_id: tenantId,
      entity: CustomFieldEntity.VEHICLE,
      print_on_invoice: true,
    },
    select: { key: true, label: true, label_en: true },
  });
  const vehicle = await tx.vehicle.findFirst({
    where,
    select: { custom_fields: true },
  });
  const values = { ...asPlainRecord(vehicle?.custom_fields) };
  const kept = new Set(change.keepKeys);
  const cleared = printable
    .map((definition) => definition.key)
    .filter(
      (key) =>
        Object.hasOwn(values, key) &&
        !kept.has(key) &&
        !RESERVED_CUSTOM_FIELD_KEYS.has(key),
    )
    .sort();
  for (const key of cleared) delete values[key];

  await tx.vehicle.updateMany({
    where,
    data: {
      owner_change_count: { increment: 1 },
      ...(cleared.length > 0
        ? { custom_fields: values as Prisma.InputJsonObject }
        : {}),
    },
  });
  if (cleared.length > 0) {
    await writeClearedFieldsAudit(tx, tenantId, vehicleId, cleared);
    change.cleared?.push(
      ...printable
        .filter((definition) => cleared.includes(definition.key))
        .map(({ key, label, label_en }) => ({ key, label, label_en }))
        .sort((left, right) => left.key.localeCompare(right.key)),
    );
  }
}

/** Names the cleared fields, never their values. */
async function writeClearedFieldsAudit(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
  keys: readonly string[],
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  const fields = keys.map((key) => `custom_fields.${key}`);
  await tx.auditLog.create({
    data: {
      tenant_id: tenantId,
      entity_type: 'Vehicle',
      entity_id: vehicleId,
      action: AuditLogAction.UPDATE,
      actor_user_id: user?.userId ?? null,
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source: VEHICLE_OWNER_CHANGE_SOURCE,
      changed_fields: fields,
      redacted_fields: fields,
    },
  });
}
