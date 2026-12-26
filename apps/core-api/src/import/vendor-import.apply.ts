import { BadRequestException } from '@nestjs/common';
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
import { ibanChangeColumns } from '../vendor/vendor-bank-change.js';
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
import type { VendorContact } from './vendor-import.fields.js';
import {
  mergeVendorContacts,
  replacesStoredIban,
  vendorRecordIssues,
} from './vendor-import.merge.js';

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

const ADDRESS_FIELDS = [
  'address_street',
  'address_zip',
  'address_city',
  'address_country',
] as const;

/** Address columns of a planned row. Blank cells stay unset. */
function readAddressFields(
  payload: Record<string, unknown>,
): Record<(typeof ADDRESS_FIELDS)[number], string | null> {
  const read = (key: (typeof ADDRESS_FIELDS)[number]) =>
    typeof payload[key] === 'string' && payload[key] !== ''
      ? payload[key]
      : null;
  return {
    address_street: read('address_street'),
    address_zip: read('address_zip'),
    address_city: read('address_city'),
    address_country: read('address_country'),
  };
}

type TextField = 'phone' | 'own_customer_number' | 'vat_id' | 'iban' | 'bic';
type NumberField = 'payment_term_days' | 'skonto_days' | 'skonto_percent';

/** Supplier record columns of a planned row; blank cells are null. */
function readMasterFields(payload: Record<string, unknown>) {
  const text = (key: TextField) =>
    typeof payload[key] === 'string' && payload[key] !== ''
      ? payload[key]
      : null;
  const num = (key: NumberField) =>
    typeof payload[key] === 'number' ? payload[key] : null;
  return {
    phone: text('phone'),
    own_customer_number: text('own_customer_number'),
    vat_id: text('vat_id'),
    iban: text('iban'),
    bic: text('bic'),
    payment_term_days: num('payment_term_days'),
    skonto_days: num('skonto_days'),
    skonto_percent: num('skonto_percent'),
  };
}

function readContact(payload: Record<string, unknown>): VendorContact | null {
  return (payload.contact as VendorContact | null | undefined) ?? null;
}

type StoredMasterFields = {
  phone: string | null;
  own_customer_number: string | null;
  vat_id: string | null;
  iban: string | null;
  bic: string | null;
  payment_term_days: number | null;
  skonto_days: number | null;
  skonto_percent: Prisma.Decimal | null;
};

/** The stored columns with the Skonto percent as a plain number. */
function storedMasterFields(vendor: StoredMasterFields) {
  return {
    ...readMasterFields(vendor),
    skonto_percent:
      vendor.skonto_percent == null ? null : Number(vendor.skonto_percent),
  };
}

function pickVendorAuditSnapshot(
  vendor: StoredMasterFields & {
    contacts?: unknown;
    name: string;
    account_number: string | null;
    email: string | null;
    address_street: string | null;
    address_zip: string | null;
    address_city: string | null;
    address_country: string | null;
    supportedBrands?: Array<{ id: number }>;
  },
): Record<string, unknown> {
  return {
    name: vendor.name,
    account_number: vendor.account_number,
    email: vendor.email,
    address_street: vendor.address_street,
    address_zip: vendor.address_zip,
    address_city: vendor.address_city,
    address_country: vendor.address_country,
    ...storedMasterFields(vendor),
    contacts: vendor.contacts,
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
  const contact = readContact(payload);
  const created = await tx.vendor.create({
    data: {
      tenant_id: ctx.tenantId,
      name: String(payload.name),
      account_number:
        typeof payload.account_number === 'string'
          ? payload.account_number
          : null,
      ...readMasterFields(payload),
      contacts: contact ? [contact] : [],
      email: typeof payload.email === 'string' ? payload.email : null,
      ...readAddressFields(payload),
      supportedBrands:
        brandIds.length > 0
          ? { connect: brandIds.map((id) => ({ id })) }
          : undefined,
    },
    include: { supportedBrands: { select: { id: true } } },
  });

  // A file without supplier numbers leaves no mapping behind.
  if (externalId) {
    await createExternalMapping(
      tx,
      ctx.tenantId,
      ImportEntityType.VENDOR,
      ctx.job.source_system,
      externalId,
      created.id,
      ctx.job.id,
    );
  }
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

/** The record columns an update writes, checked against the stored supplier. */
function checkedMasterUpdate(
  existing: StoredMasterFields & { address_country: string | null },
  payload: Record<string, unknown>,
  options: ImportJobOptions,
) {
  const incoming = readMasterFields(payload);
  // The choice "same supplier" can target a record the dry run did not check.
  const [invalid] = vendorRecordIssues(
    {
      ...storedMasterFields(existing),
      address_country: existing.address_country,
    },
    { ...incoming, ...readAddressFields(payload) },
    options.fill_empty_only === true,
  );
  if (invalid) {
    throw new BadRequestException({
      code: invalid.code,
      message: invalid.message,
    });
  }
  return replacesStoredIban({ iban: existing.iban }, incoming.iban)
    ? { ...incoming, iban: null, bic: null }
    : incoming;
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

  const incoming = checkedMasterUpdate(existing, payload, options);

  const data: Prisma.VendorUncheckedUpdateInput = assignImportUpdateFields(
    {
      name: existing.name,
      account_number: existing.account_number,
      email: existing.email,
      address_street: existing.address_street,
      address_zip: existing.address_zip,
      address_city: existing.address_city,
      address_country: existing.address_country,
      ...storedMasterFields(existing),
    },
    [
      ['name', payload.name],
      ['account_number', payload.account_number],
      ['email', payload.email],
      ...ADDRESS_FIELDS.map((key) => [key, payload[key]] as const),
      ...Object.entries(incoming),
    ],
    options,
  );

  // A first IBAN has no phone confirmation: drop the one left from a cleared IBAN (AUT-3702).
  // A stored IBAN is never replaced here, so no confirmation is ever required.
  Object.assign(
    data,
    ibanChangeColumns(
      existing.iban,
      data.iban as string | undefined,
      undefined,
      ctx.actorUserId,
    ),
  );

  const brandIds = readBrandIds(payload);
  const fillEmptyOnly = options.fill_empty_only === true;
  // An empty brand list keeps the stored brands.
  if (
    brandIds.length > 0 &&
    (!fillEmptyOnly || existing.supportedBrands.length === 0)
  ) {
    data.supportedBrands = { set: brandIds.map((id) => ({ id })) };
  }

  const contacts = mergeVendorContacts(
    existing.contacts,
    readContact(payload),
    fillEmptyOnly,
  );
  if (contacts) {
    data.contacts = contacts;
  }

  const updated = await tx.vendor.update({
    where: { id: existing.id },
    data,
    include: { supportedBrands: { select: { id: true } } },
  });

  if (externalId) {
    await upsertExternalMapping(
      tx,
      ctx.tenantId,
      ImportEntityType.VENDOR,
      ctx.job.source_system,
      externalId,
      updated.id,
      ctx.job.id,
    );
  }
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
