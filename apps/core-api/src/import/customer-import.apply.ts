import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
} from '@prisma/client';
import { resolveImportExternalId } from './import-apply.errors.js';
import { pickCustomerAuditSnapshot } from './import-audit.util.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import {
  createExternalMapping,
  upsertExternalMapping,
} from './import-external-id.store.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import { confirmationAfterEmailWrite } from '../customer/customer-contact-email.js';
import { withPhoneDigits } from '../customer/customer-phone.util.js';
import {
  recordImportRowBeforeSnapshot,
  recordImportRowEntityId,
} from './import-row-snapshot.util.js';
import { assignImportUpdateFields } from './import-update-data.util.js';
import {
  mergeCustomFieldValuesForUpdate,
  pickIncomingCustomFields,
} from './import-custom-fields.util.js';
import type { ImportJobOptions } from './import.types.js';

export type CustomerApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

type CustomerSnapshotFields = {
  type: string;
  company_name: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  vat_id: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
};

function buildCustomerUpdateData(
  existing: CustomerSnapshotFields,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Prisma.CustomerUpdateInput {
  const data = assignImportUpdateFields(
    existing,
    [
      ['type', payload.type],
      ['company_name', payload.company_name],
      ['first_name', payload.first_name],
      ['last_name', payload.last_name],
      ['email', payload.email],
      ['phone', payload.phone],
      ['vat_id', payload.vat_id],
      ['address_street', payload.address_street],
      ['address_zip', payload.address_zip],
      ['address_city', payload.address_city],
      ['address_country', payload.address_country],
    ],
    options,
  );
  // A changed address withdraws the advisor's confirmation for order communication (ADR-0025 §8).
  if (confirmationAfterEmailWrite(existing.email, data) === false) {
    data.contact_email_ok = false;
  }
  return withPhoneDigits(data);
}

async function applyCustomerGdprState(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  if (payload.privacy_objection !== true && payload.mail_stop !== true) {
    return;
  }
  const legalEntities = await tx.legalEntity.findMany({
    where: { tenant_id: tenantId, is_active: true },
    select: { id: true },
  });
  for (const le of legalEntities) {
    await tx.customerCommunicationState.upsert({
      where: {
        tenant_id_controller_legal_entity_id_customer_id: {
          tenant_id: tenantId,
          controller_legal_entity_id: le.id,
          customer_id: customerId,
        },
      },
      create: {
        tenant_id: tenantId,
        controller_legal_entity_id: le.id,
        customer_id: customerId,
        processing_status: 'RESTRICTED',
      },
      update: {
        processing_status: 'RESTRICTED',
      },
    });
  }
}

async function createCustomer(
  tx: Prisma.TransactionClient,
  ctx: CustomerApplyContext,
  rowNo: number,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const createCf = pickIncomingCustomFields(payload);
  const legacyRestricted = payload.legacy_restricted === true;
  const legacyRestrictedReason =
    typeof payload.legacy_restricted_reason === 'string'
      ? payload.legacy_restricted_reason
      : 'GDPR_INACTIVE_3Y';
  const created = await tx.customer.create({
    data: withPhoneDigits({
      tenant_id: ctx.tenantId,
      type: payload.type as Prisma.CustomerCreateInput['type'],
      company_name: payload.company_name as string | null,
      first_name: String(payload.first_name),
      last_name: String(payload.last_name),
      email: payload.email as string | null,
      phone: payload.phone as string | null,
      vat_id: payload.vat_id as string | null,
      address_street: payload.address_street as string | null,
      address_zip: payload.address_zip as string | null,
      address_city: payload.address_city as string | null,
      address_country: (payload.address_country as string | null) ?? 'AT',
      ...(createCf ? { custom_fields: createCf as Prisma.InputJsonValue } : {}),
      ...(legacyRestricted
        ? {
            legacy_restricted_at: new Date(),
            legacy_restricted_reason: legacyRestrictedReason,
          }
        : {}),
    }),
  });
  await applyCustomerGdprState(tx, ctx.tenantId, created.id, payload);
  await createExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.CUSTOMER,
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
    'Customer',
    created.id,
    AuditLogAction.CREATE,
    null,
    {
      ...pickCustomerAuditSnapshot(created),
      ...(createCf ? { custom_fields: created.custom_fields ?? createCf } : {}),
    },
  );
}

async function updateCustomer(
  tx: Prisma.TransactionClient,
  ctx: CustomerApplyContext,
  rowNo: number,
  entityId: string,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const before = await tx.customer.findFirst({
    where: { tenant_id: ctx.tenantId, id: entityId },
  });
  if (!before) {
    throw new Error('Customer not found');
  }
  const incomingCf = pickIncomingCustomFields(payload);
  const options = (ctx.job.options_json as ImportJobOptions) ?? {};
  const beforeSnapshot = {
    ...pickCustomerAuditSnapshot(before),
    contact_email_ok: before.contact_email_ok,
    ...(incomingCf ? { custom_fields: before.custom_fields } : {}),
  };
  const updateData = buildCustomerUpdateData(before, payload, options);
  if (payload.legacy_restricted === true && !before.legacy_restricted_at) {
    updateData.legacy_restricted_at = new Date();
    updateData.legacy_restricted_reason =
      typeof payload.legacy_restricted_reason === 'string'
        ? payload.legacy_restricted_reason
        : 'GDPR_INACTIVE_3Y';
  }
  if (incomingCf) {
    updateData.custom_fields = mergeCustomFieldValuesForUpdate(
      before.custom_fields,
      incomingCf,
      options.fill_empty_only === true,
    ) as Prisma.InputJsonValue;
  }
  const after = await tx.customer.update({
    where: { id: entityId },
    data: updateData,
  });
  await applyCustomerGdprState(tx, ctx.tenantId, after.id, payload);
  await upsertExternalMapping(
    tx,
    ctx.tenantId,
    ImportEntityType.CUSTOMER,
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
    'Customer',
    after.id,
    AuditLogAction.UPDATE,
    {
      ...pickCustomerAuditSnapshot(before),
      ...(incomingCf ? { custom_fields: before.custom_fields } : {}),
    },
    {
      ...pickCustomerAuditSnapshot(after),
      ...(incomingCf ? { custom_fields: after.custom_fields } : {}),
    },
  );
}

/** Writes one planned customer row. CREATE adds a customer, UPDATE changes an existing one. */
export async function applyCustomerImportRow(
  tx: Prisma.TransactionClient,
  ctx: CustomerApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as Record<string, unknown>;
  const externalId = resolveImportExternalId(payload, row.external_id);
  delete payload.external_id;

  if (row.action === ImportRowAction.CREATE) {
    await createCustomer(tx, ctx, row.row_no, externalId, payload);
    return;
  }
  if (row.action === ImportRowAction.UPDATE && row.entity_id) {
    await updateCustomer(
      tx,
      ctx,
      row.row_no,
      row.entity_id,
      externalId,
      payload,
    );
  }
}
