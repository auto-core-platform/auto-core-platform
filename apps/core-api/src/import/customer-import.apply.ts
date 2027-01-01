import { withImpliedPaymentMode } from '../customer/customer-payment-terms.access.js';
import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
} from '@prisma/client';
import { customerCountry } from '../customer/customer-company-country.js';
import { applyBillToLinks } from './customer-import.bill-to.js';
import { resolveImportExternalId } from './import-apply.errors.js';
import { pickCustomerAuditSnapshot } from './import-audit.util.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import {
  createExternalMapping,
  upsertExternalMapping,
} from './import-external-id.store.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import { confirmationAfterEmailWrite } from '../customer/customer-contact-email.js';
import { withMarketingContactFlags } from '../customer/customer-marketing-flags.js';
import {
  customerPhones,
  readFurtherPhones,
  REVEAL_CUSTOMER_PHONES,
  toPhoneColumns,
  type StoredCustomerPhones,
} from '../customer/customer-phones.js';
import { lockSingleTenantTableRow } from '../purchase/purchase-lock.helpers.js';
import { planImportedPhones } from './customer-import.phones.js';
import {
  recordImportRowBeforeSnapshot,
  recordImportRowEntityId,
} from './import-row-snapshot.util.js';
import { assignImportUpdateFields } from './import-update-data.util.js';
import {
  mergeCustomFieldValuesForUpdate,
  pickIncomingCustomFields,
} from './import-custom-fields.util.js';
import {
  planBlockUpdate,
  type CustomerTermsFields,
} from './customer-import.terms.js';
import type { ImportJobOptions } from './import.types.js';
import { assertCustomerNotErased } from '../customer/customer-erased.js';

export type CustomerApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

export type CustomerSnapshotFields = StoredCustomerPhones & {
  type: string;
  company_name: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  vat_id: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  salutation: string | null;
  title: string | null;
  title_suffix: string | null;
  letter_salutation: string | null;
  block_level: string;
  block_reason: string | null;
  payment_terms_days: number | null;
  payment_terms_text: string | null;
  payment_mode: string | null;
  credit_limit: { toString(): string } | null;
};

export function buildCustomerUpdateData(
  existing: CustomerSnapshotFields,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Prisma.CustomerUpdateInput {
  const data = assignImportUpdateFields(
    {
      ...existing,
      // NULL is "auf Rechnung": a fill-empty import must not turn it into "sofort".
      payment_mode: existing.payment_mode ?? 'ON_ACCOUNT',
      credit_limit:
        existing.credit_limit === null ? null : Number(existing.credit_limit),
    },
    [
      ['type', payload.type],
      ['company_name', payload.company_name],
      ['first_name', payload.first_name],
      ['last_name', payload.last_name],
      ['email', payload.email],
      ['vat_id', payload.vat_id],
      ['address_street', payload.address_street],
      ['address_zip', payload.address_zip],
      ['address_city', payload.address_city],
      ['address_country', payload.address_country],
      ['salutation', payload.salutation],
      ['title', payload.title],
      ['title_suffix', payload.title_suffix],
      ['letter_salutation', payload.letter_salutation],
      ['payment_terms_days', payload.payment_terms_days],
      ['payment_terms_text', payload.payment_terms_text],
      ['payment_mode', payload.payment_mode],
      ['credit_limit', payload.credit_limit],
    ],
    options,
  );
  // A changed address withdraws the advisor's confirmation for order communication (ADR-0025 §8).
  if (confirmationAfterEmailWrite(existing.email, data) === false) {
    data.contact_email_ok = false;
  }
  Object.assign(data, planBlockUpdate(existing, payload, options));
  // Fill-empty never replaces how a customer pays; otherwise new own days mean "auf Rechnung" (AUT-4520).
  if (!options.fill_empty_only && payload.payment_mode === undefined) {
    const implied = withImpliedPaymentMode(
      { payment_terms_days: payload.payment_terms_days as number | undefined },
      existing,
    );
    if (implied.payment_terms_days !== undefined) {
      Object.assign(data, implied);
    }
  }
  const phones = planImportedPhones(customerPhones(existing), payload, options);
  return phones.changed ? { ...data, ...toPhoneColumns(phones.next) } : data;
}

function billToContext(ctx: CustomerApplyContext) {
  return {
    tenantId: ctx.tenantId,
    sourceSystem: ctx.job.source_system,
    jobId: ctx.job.id,
    actorUserId: ctx.actorUserId,
    audit: ctx.audit,
  };
}

function marketingFlags(payload: Record<string, unknown>) {
  return {
    privacyObjection: payload.privacy_objection === true,
    mailStop: payload.mail_stop === true,
  };
}

/** Id of the tenant's price group with this code, or undefined when none exists. */
async function resolvePriceGroupId(
  tx: Prisma.TransactionClient,
  tenantId: string,
  payload: Record<string, unknown>,
): Promise<string | undefined> {
  if (typeof payload.labor_price_group_code !== 'string') {
    return undefined;
  }
  const group = await tx.laborPriceGroup.findFirst({
    where: { tenant_id: tenantId, code: payload.labor_price_group_code },
    select: { id: true },
  });
  return group?.id;
}

/** The price group change of an update row: its write and the value an undo restores. */
async function planPriceGroupUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  payload: Record<string, unknown>,
  currentGroupId: string | null,
  options: ImportJobOptions,
): Promise<{
  before: Record<string, unknown>;
  update: Prisma.CustomerUpdateInput;
}> {
  const groupId = await resolvePriceGroupId(tx, tenantId, payload);
  if (!groupId || (options.fill_empty_only && currentGroupId)) {
    return { before: {}, update: {} };
  }
  return {
    before: { labor_price_group_id: currentGroupId },
    update: { labor_price_group: { connect: { id: groupId } } },
  };
}

/** Salutation, block and payment terms of a new customer; absent cells keep the column defaults. */
function pickCreateTerms(
  payload: Record<string, unknown>,
): CustomerTermsFields {
  const terms = payload as CustomerTermsFields;
  return {
    salutation: terms.salutation,
    title: terms.title,
    title_suffix: terms.title_suffix,
    letter_salutation: terms.letter_salutation,
    block_level: terms.block_level,
    block_reason: terms.block_reason,
    payment_terms_days: terms.payment_terms_days,
    payment_terms_text: terms.payment_terms_text,
    payment_mode: terms.payment_mode,
    credit_limit: terms.credit_limit,
  };
}

async function createCustomer(
  tx: Prisma.TransactionClient,
  ctx: CustomerApplyContext,
  rowNo: number,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const createCf = pickIncomingCustomFields(payload);
  const customFields = withMarketingContactFlags(
    createCf,
    marketingFlags(payload),
  );
  const hasCustomFields = Object.keys(customFields).length > 0;
  const legacyRestricted = payload.legacy_restricted === true;
  const legacyRestrictedReason =
    typeof payload.legacy_restricted_reason === 'string'
      ? payload.legacy_restricted_reason
      : 'GDPR_INACTIVE_3Y';
  const priceGroupId = await resolvePriceGroupId(tx, ctx.tenantId, payload);
  const created = await tx.customer.create({
    data: {
      tenant_id: ctx.tenantId,
      ...(priceGroupId ? { labor_price_group_id: priceGroupId } : {}),
      type: payload.type as Prisma.CustomerCreateInput['type'],
      company_name: payload.company_name as string | null,
      first_name: String(payload.first_name),
      last_name: String(payload.last_name),
      email: payload.email as string | null,
      ...toPhoneColumns(planImportedPhones([], payload, {}).next),
      vat_id: payload.vat_id as string | null,
      address_street: payload.address_street as string | null,
      address_zip: payload.address_zip as string | null,
      address_city: payload.address_city as string | null,
      address_country: await customerCountry(
        tx,
        ctx.tenantId,
        payload.address_country as string | null,
      ),
      ...pickCreateTerms(payload),
      ...(hasCustomFields
        ? { custom_fields: customFields as Prisma.InputJsonValue }
        : {}),
      ...(legacyRestricted
        ? {
            legacy_restricted_at: new Date(),
            legacy_restricted_reason: legacyRestrictedReason,
          }
        : {}),
    },
  });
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
  await applyBillToLinks(
    tx,
    billToContext(ctx),
    created.id,
    externalId,
    payload,
    {},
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
      ...(hasCustomFields
        ? { custom_fields: created.custom_fields ?? customFields }
        : {}),
    },
  );
}

/** Restriction fields this run sets, with the before values the undo restores. */
function planLegacyRestriction(
  before: {
    legacy_restricted_at: Date | null;
    legacy_restricted_reason: string | null;
  },
  payload: Record<string, unknown>,
): {
  before: Record<string, null | string>;
  update: Prisma.CustomerUpdateInput;
} {
  if (payload.legacy_restricted !== true || before.legacy_restricted_at) {
    return { before: {}, update: {} };
  }
  return {
    before: {
      legacy_restricted_at: null,
      legacy_restricted_reason: before.legacy_restricted_reason ?? null,
    },
    update: {
      legacy_restricted_at: new Date(),
      legacy_restricted_reason:
        typeof payload.legacy_restricted_reason === 'string'
          ? payload.legacy_restricted_reason
          : 'GDPR_INACTIVE_3Y',
    },
  };
}

async function updateCustomer(
  tx: Prisma.TransactionClient,
  ctx: CustomerApplyContext,
  rowNo: number,
  entityId: string,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  // The numbers are planned again on the locked row: a change after the preview must not be lost.
  await lockSingleTenantTableRow(
    tx,
    'customers',
    ctx.tenantId,
    entityId,
    'FOR NO KEY UPDATE',
  );
  const before = await tx.customer.findFirst({
    where: { tenant_id: ctx.tenantId, id: entityId },
    omit: REVEAL_CUSTOMER_PHONES,
  });
  if (!before) {
    throw new Error('Customer not found');
  }
  // Erased after the preview: the row fails with the reason and writes nothing.
  await assertCustomerNotErased(tx, ctx.tenantId, entityId);
  const incomingCf = pickIncomingCustomFields(payload);
  const options = (ctx.job.options_json as ImportJobOptions) ?? {};
  const flags = marketingFlags(payload);
  const writeCustomFields =
    incomingCf != null || flags.privacyObjection || flags.mailStop;
  const priceGroup = await planPriceGroupUpdate(
    tx,
    ctx.tenantId,
    payload,
    before.labor_price_group_id,
    options,
  );
  const restriction = planLegacyRestriction(before, payload);
  const beforeSnapshot = {
    ...pickCustomerAuditSnapshot(before),
    phone_kind: before.phone_kind,
    phone_note: before.phone_note,
    further_phones: readFurtherPhones(before.further_phones),
    further_phone_digits: before.further_phone_digits,
    ...priceGroup.before,
    ...restriction.before,
    default_bill_to_customer_id: before.default_bill_to_customer_id,
    contact_email_ok: before.contact_email_ok,
    ...(writeCustomFields ? { custom_fields: before.custom_fields } : {}),
  };
  const updateData = buildCustomerUpdateData(before, payload, options);
  Object.assign(updateData, priceGroup.update);
  Object.assign(updateData, restriction.update);
  if (writeCustomFields) {
    updateData.custom_fields = withMarketingContactFlags(
      incomingCf
        ? mergeCustomFieldValuesForUpdate(
            before.custom_fields,
            incomingCf,
            options.fill_empty_only === true,
          )
        : before.custom_fields,
      flags,
    ) as Prisma.InputJsonValue;
  }
  const after = await tx.customer.update({
    where: { id: entityId },
    data: updateData,
    // Revealed, so the audit names a change of further numbers only.
    omit: REVEAL_CUSTOMER_PHONES,
  });
  await applyBillToLinks(
    tx,
    billToContext(ctx),
    after.id,
    externalId,
    payload,
    options,
  );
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
      ...(writeCustomFields ? { custom_fields: before.custom_fields } : {}),
    },
    {
      ...pickCustomerAuditSnapshot(after),
      ...(writeCustomFields ? { custom_fields: after.custom_fields } : {}),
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
