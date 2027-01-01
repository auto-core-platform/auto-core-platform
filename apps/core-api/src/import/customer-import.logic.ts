import {
  findCountryPack,
  resolveCountryPack,
} from '../common/country-pack/country-pack.registry.js';
import { normalizeCustomerVatId } from '../customer/customer-vat-id.validation.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
  NormalizedCustomerRow,
} from './import.types.js';
import { ImportRowAction } from '@prisma/client';
import { CONSENT_COLUMN_KEYS, IMPORT_ERROR_CODES } from './import.constants.js';
import {
  readImportCountry,
  readImportEmail,
  readImportPhone,
} from './customer-import.contact.js';
import {
  PHONE_KIND_FIELDS,
  planImportedPhones,
  readCustomerPhoneKindFields,
} from './customer-import.phones.js';
import {
  customerPhones,
  type StoredCustomerPhones,
} from '../customer/customer-phones.js';
import type { CustomFieldDefinitionLike } from '../custom-fields/custom-fields.validation.js';
import {
  areCustomFieldsEqual,
  extractDryRunCustomFields,
  type MappedCustomField,
} from './import-custom-fields.util.js';
import {
  buildGdprSkippedCustomerRow,
  evaluateCustomerGdprRow,
  gdprNormalizedFields,
} from './customer-import.gdpr.js';
import {
  customerDisplayName,
  customerNameChange,
  customerNameKey,
  emailInUseWarning,
  hasOtherName,
  type CustomerEmailMatch,
  type EmailHolderInFile,
} from './customer-import.email-match.js';

import {
  keepsStoredBlock,
  planBlockUpdate,
  readCustomerTermsFields,
} from './customer-import.terms.js';

export { customerNameKey };

export type CustomFieldsDryRunContext = {
  mappedFields: readonly MappedCustomField[];
  defsByKey: ReadonlyMap<string, CustomFieldDefinitionLike>;
};

type StoredEmailHolder = { id: string; record: Record<string, unknown> };

export type CustomerMatchContext = {
  /** Stored customers an earlier row of the file already matched by e-mail. */
  matchedByEmailInFile?: Set<string>;
  mappingByExternalId: Map<string, string>;
  /** Every stored customer per e-mail: an address may be shared (AUT-4311). */
  customerByEmail: Map<string, StoredEmailHolder[]>;
  customerById: Map<string, Record<string, unknown>>;
  /** AUT-4698: erased records; a row that matches one is skipped. */
  erasedCustomerIds?: ReadonlySet<string>;
  duplicateNameKeys: Set<string>;
  externalIdSeenInFile: Map<string, number>;
  /** Name behind each e-mail an earlier row of the file claims. */
  emailHoldersInFile: Map<string, EmailHolderInFile>;
  /** External id per customer id, to name the holder of an e-mail. */
  externalIdByEntityId?: ReadonlyMap<string, string>;
  /** Tenant price group codes; absent where the caller does not resolve price groups. */
  priceGroupCodes?: ReadonlySet<string>;
  /** External ids of the uploaded file, so a bill-to may point at a later row. */
  fileExternalIds?: ReadonlySet<string>;
  /** Bill-to id of each row of the file, to spot chains inside the file. */
  fileBillToById?: ReadonlyMap<string, string>;
  /** Payers that a row earlier in the file names as bill-to. */
  payersWithEarlierDependents?: ReadonlySet<string>;
};

function cellValue(
  record: Record<string, string>,
  mapping: Record<string, string>,
  field: string,
): string {
  const column = mapping[field];
  if (!column) {
    return '';
  }
  return record[column]?.trim() ?? '';
}

const COMPANY_TYPE_VALUES = new Set(['BUSINESS', 'COMPANY', 'FIRMA']);
const PRIVATE_TYPE_VALUES = new Set(['PRIVATE', 'PRIVAT', 'PERSON']);

/** Empty or known value maps cleanly; any other value is flagged, not guessed. */
function parseCustomerType(raw: string): {
  type: 'PRIVATE' | 'COMPANY';
  unknown: boolean;
} {
  const normalized = raw.trim().toUpperCase();
  if (COMPANY_TYPE_VALUES.has(normalized)) {
    return { type: 'COMPANY', unknown: false };
  }
  const unknown = normalized !== '' && !PRIVATE_TYPE_VALUES.has(normalized);
  return { type: 'PRIVATE', unknown };
}

/** An unrecognized type with a company name is a company (AUT-3489), otherwise private; both warn. */
function resolveCustomerType(
  parsed: ReturnType<typeof parseCustomerType>,
  raw: string,
  companyName: string | null,
  warnings: ImportRowIssue[],
): 'PRIVATE' | 'COMPANY' {
  if (!parsed.unknown) {
    return parsed.type;
  }
  warnings.push({
    code: companyName
      ? 'IMPORT_CUSTOMER_TYPE_UNKNOWN_COMPANY'
      : 'IMPORT_CUSTOMER_TYPE_UNKNOWN',
    message: `Customer type "${raw}" is not recognized; imported as ${companyName ? 'company' : 'private customer'}`,
    field: 'type',
  });
  return companyName ? 'COMPANY' : 'PRIVATE';
}

function isEmpty(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === '';
}

function formatComparable(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

function validateVatId(
  country: string | null,
  vatId: string | null,
  options: ImportJobOptions,
): {
  vatId: string | null;
  issues: ImportRowIssue[];
  warnings: ImportRowIssue[];
} {
  const issues: ImportRowIssue[] = [];
  if (!vatId) {
    return { vatId: null, issues, warnings: [] };
  }
  const countryIso = country?.trim().toUpperCase() ?? '';
  const pack = findCountryPack(countryIso);
  const valid = pack
    ? pack.validateVatId(vatId)
    : countryIso !== '' ||
      resolveCountryPack('AT').validateVatId(vatId) ||
      resolveCountryPack('DE').validateVatId(vatId);

  if (!valid) {
    const issue: ImportRowIssue = {
      code: 'CUSTOMER_VAT_ID_INVALID',
      message: 'vat_id is not a valid AT/DE VAT identifier format',
      field: 'vat_id',
    };
    if (options.invalid_vat_as_error) {
      issues.push(issue);
      return { vatId: null, issues, warnings: [] };
    }
    return {
      vatId: null,
      issues: [],
      warnings: [
        {
          ...issue,
          message: `${issue.message}; imported without UID`,
        },
      ],
    };
  }
  return { vatId, issues, warnings: [] };
}

/** The known price group code of a customer row, or a warning and no group. */
function resolvePriceGroupField(
  raw: string,
  known: ReadonlySet<string> | undefined,
  warnings: ImportRowIssue[],
): { labor_price_group_code?: string } {
  if (!raw || !known) {
    return {};
  }
  if (!known.has(raw)) {
    warnings.push({
      code: 'LABOR_PRICE_GROUP_UNKNOWN',
      message: `Labor price group "${raw}" not found; imported without group`,
      field: 'labor_price_group_code',
    });
    return {};
  }
  return { labor_price_group_code: raw };
}

/** A row's own id as bill-to is an error; a known id is kept for the second pass. */
function resolveBillToField(
  record: Record<string, string>,
  mapping: Record<string, string>,
  externalId: string,
  issues: ImportRowIssue[],
): { bill_to_external_id?: string } {
  const raw = cellValue(record, mapping, 'bill_to_external_id');
  if (!raw) {
    return {};
  }
  if (raw === externalId) {
    issues.push({
      code: 'CUSTOMER_BILL_TO_SELF',
      message: 'A customer cannot be its own bill-to customer',
      field: 'bill_to_external_id',
    });
    return {};
  }
  return { bill_to_external_id: raw };
}

/** Drops a bill-to id that neither the file nor the tenant's earlier imports know, with a row warning. */
export function warnOnUnknownBillTo(
  row: NormalizedCustomerRow,
  context: CustomerMatchContext,
  warnings: ImportRowIssue[],
): NormalizedCustomerRow {
  const billTo = row.bill_to_external_id;
  if (
    !billTo ||
    context.mappingByExternalId.has(billTo) ||
    context.fileExternalIds?.has(billTo)
  ) {
    return row;
  }
  warnings.push({
    code: 'CUSTOMER_BILL_TO_EXTERNAL_ID_UNKNOWN',
    message: `Bill-to customer "${billTo}" not found; imported without bill-to`,
    field: 'bill_to_external_id',
  });
  const withoutBillTo = { ...row };
  delete withoutBillTo.bill_to_external_id;
  return withoutBillTo;
}

/** Drops a bill-to whose payer has a bill-to of its own (a chain): the row is imported without it, with a warning. */
export function warnOnBillToChain(
  row: NormalizedCustomerRow,
  context: CustomerMatchContext,
  warnings: ImportRowIssue[],
): NormalizedCustomerRow {
  const billTo = row.bill_to_external_id;
  if (!billTo) {
    return row;
  }
  const payerEntityId = context.mappingByExternalId.get(billTo);
  const payerHasOwnBillTo =
    context.fileBillToById?.has(billTo) ||
    Boolean(
      payerEntityId &&
      context.customerById.get(payerEntityId)?.bill_to_external_id,
    );
  if (!payerHasOwnBillTo) {
    return row;
  }
  warnings.push({
    code: 'CUSTOMER_BILL_TO_CHAIN',
    message: `Bill-to customer "${billTo}" has its own bill-to; imported without bill-to`,
    field: 'bill_to_external_id',
  });
  const withoutBillTo = { ...row };
  delete withoutBillTo.bill_to_external_id;
  return withoutBillTo;
}

/** Marks a payer that earlier rows of the file point at, so apply knows to link them afterwards. */
export function markPayerWithEarlierDependents(
  row: NormalizedCustomerRow,
  context: CustomerMatchContext,
): NormalizedCustomerRow {
  return context.payersWithEarlierDependents?.has(row.external_id)
    ? { ...row, has_deferred_bill_to_dependents: true }
    : row;
}

function consentColumnWarnings(
  record: Record<string, string>,
): ImportRowIssue[] {
  return Object.keys(record)
    .filter((key) => CONSENT_COLUMN_KEYS.has(key.trim().toLowerCase()))
    .map((key) => ({
      code: 'IMPORT_CONSENT_COLUMN_IGNORED',
      message: `Consent/marketing column "${key}" is ignored`,
      field: key,
    }));
}

/**
 * A company row keeps only a real contact person (AUT-2994): a name part that repeats the company name, or the "-"
 * placeholder, is none. A company row without a company name takes its only (or twice given) name as that.
 */
function readCompanyIdentity(
  companyName: string | null,
  firstName: string,
  lastName: string,
) {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const single =
    !firstName || !lastName || same(firstName, lastName)
      ? lastName || firstName
      : null;
  const name = companyName ?? single;
  if (!name) {
    return null;
  }
  const contact = (part: string) =>
    part === '-' || same(part, name) ? '' : part;
  return {
    type: 'COMPANY' as const,
    companyName: name,
    firstName: contact(firstName),
    lastName: contact(lastName),
  };
}

/** Type and names of a row; null (with an issue) when no name is given at all. */
function readCustomerIdentity(
  record: Record<string, string>,
  mapping: Record<string, string>,
  warnings: ImportRowIssue[],
  issues: ImportRowIssue[],
) {
  const typeRaw = cellValue(record, mapping, 'type');
  const parsed = parseCustomerType(typeRaw);
  const companyName = cellValue(record, mapping, 'company_name') || null;
  const type = resolveCustomerType(parsed, typeRaw, companyName, warnings);
  let firstName = cellValue(record, mapping, 'first_name');
  let lastName = cellValue(record, mapping, 'last_name');
  if (isEmpty(firstName) && isEmpty(lastName) && !companyName) {
    issues.push({
      code: 'IMPORT_CUSTOMER_NAME_REQUIRED',
      message: 'first name, last name or company name is required',
    });
    return null;
  }
  const company =
    type === 'COMPANY'
      ? readCompanyIdentity(companyName, firstName, lastName)
      : null;
  if (company) {
    return company;
  }
  if (isEmpty(lastName)) {
    lastName = '-';
  }
  if (isEmpty(firstName)) {
    firstName = '-';
  }
  return { type, companyName, firstName, lastName };
}

export function normalizeCustomerRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  options: ImportJobOptions,
  customFieldsContext?: CustomFieldsDryRunContext,
  priceGroupCodes?: ReadonlySet<string>,
): {
  row: NormalizedCustomerRow | null;
  issues: ImportRowIssue[];
  warnings: ImportRowIssue[];
} {
  const issues: ImportRowIssue[] = [];
  const warnings: ImportRowIssue[] = [];

  warnings.push(...consentColumnWarnings(record));

  const externalId = cellValue(record, mapping, 'external_id');
  const gdpr = evaluateCustomerGdprRow(record, mapping, options);
  if (gdpr.skip) {
    return {
      row: buildGdprSkippedCustomerRow(externalId, gdpr.skip),
      issues,
      warnings,
    };
  }

  if (!externalId) {
    issues.push({
      code: 'IMPORT_EXTERNAL_ID_REQUIRED',
      message: 'external_id is required',
      field: 'external_id',
    });
    return { row: null, issues, warnings };
  }

  const identity = readCustomerIdentity(record, mapping, warnings, issues);
  if (!identity) {
    return { row: null, issues, warnings };
  }
  const { type, companyName, firstName, lastName } = identity;

  const email = readImportEmail(cellValue(record, mapping, 'email'), warnings);
  const vatRaw = normalizeCustomerVatId(cellValue(record, mapping, 'vat_id'));
  const countryRaw = cellValue(record, mapping, 'address_country');
  const country = readImportCountry(countryRaw, warnings);

  // An unknown country is still a foreign one: the UID is not held to the AT/DE format.
  const vatResult = validateVatId(country ?? countryRaw, vatRaw, options);
  issues.push(...vatResult.issues);
  warnings.push(...vatResult.warnings);

  const priceGroupField = resolvePriceGroupField(
    cellValue(record, mapping, 'labor_price_group_code'),
    priceGroupCodes,
    warnings,
  );

  const customFields = extractDryRunCustomFields(
    record,
    customFieldsContext,
    issues,
  );
  const terms = readCustomerTermsFields(record, mapping, issues, warnings);

  const row: NormalizedCustomerRow = {
    external_id: externalId,
    type,
    company_name: companyName,
    first_name: firstName,
    last_name: lastName,
    email,
    phone: readImportPhone(cellValue(record, mapping, 'phone'), warnings),
    ...readCustomerPhoneKindFields(record, mapping, warnings),
    vat_id: vatResult.vatId,
    address_street: cellValue(record, mapping, 'address_street') || null,
    address_zip: cellValue(record, mapping, 'address_zip') || null,
    address_city: cellValue(record, mapping, 'address_city') || null,
    address_country: country,
    custom_fields: customFields,
    ...terms,
    ...priceGroupField,
    ...resolveBillToField(record, mapping, externalId, issues),
    ...gdprNormalizedFields(gdpr),
  };

  if (issues.length > 0) {
    return { row: null, issues, warnings };
  }

  return { row, issues, warnings };
}

const NON_PROFILE_PAYLOAD_KEYS = new Set([
  'legacy_restricted',
  'legacy_restricted_reason',
  'privacy_objection',
  'mail_stop',
  'has_deferred_bill_to_dependents',
]);

export function customerComparableForUpdate(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(payload).filter(
      ([key, value]) =>
        !NON_PROFILE_PAYLOAD_KEYS.has(key) && value !== null && value !== '',
    ),
  );
}

const TERMS_KEYS = [
  'salutation',
  'title',
  'title_suffix',
  'letter_salutation',
  'block_level',
  'block_reason',
  'payment_terms_days',
  'payment_terms_text',
  'payment_mode',
  'credit_limit',
] as const;

function pickTermsFields(row: NormalizedCustomerRow) {
  return Object.fromEntries(
    TERMS_KEYS.filter((key) => row[key] !== undefined).map((key) => [
      key,
      row[key],
    ]),
  );
}

function pickPhoneKindFields(row: NormalizedCustomerRow) {
  return Object.fromEntries(
    PHONE_KIND_FIELDS.filter((key) => row[key]).map((key) => [key, row[key]]),
  );
}

function planStoredPhones(
  existing: Record<string, unknown>,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
) {
  return planImportedPhones(
    customerPhones(existing as StoredCustomerPhones),
    payload,
    options,
  );
}

/**
 * Whether an update of this customer would write nothing. Two parts follow their own rule: the stored
 * block NONE counts as empty and a block is never lowered, and phone numbers are compared as a list.
 */
function writesNothing(
  existing: Record<string, unknown>,
  desired: Record<string, unknown>,
  options: ImportJobOptions,
): boolean {
  const profile = { ...desired };
  delete profile.block_level;
  delete profile.block_reason;
  for (const field of ['phone', ...PHONE_KIND_FIELDS]) {
    delete profile[field];
  }
  return (
    recordsEqual(existing, profile, options.fill_empty_only === true) &&
    Object.keys(planBlockUpdate(existing, desired, options)).length === 0 &&
    !planStoredPhones(existing, desired, options).changed
  );
}

/** One warning per column whose number does not fit any more; the stored numbers stay. */
function warnOnFullPhones(
  existing: Record<string, unknown> | undefined,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
  warnings: ImportRowIssue[],
): void {
  if (!existing) {
    return;
  }
  for (const field of planStoredPhones(existing, payload, options).dropped) {
    warnings.push({
      code: 'IMPORT_CUSTOMER_PHONES_FULL',
      message: 'The customer already has five phone numbers; not imported',
      field,
    });
  }
}

function warnOnKeptBlock(
  existing: Record<string, unknown> | undefined,
  payload: Record<string, unknown>,
  warnings: ImportRowIssue[],
): void {
  if (existing && keepsStoredBlock(existing, payload)) {
    warnings.push({
      code: 'IMPORT_CUSTOMER_BLOCK_KEPT',
      message: 'The stored customer block is kept; an import never lowers it',
      field: 'block_level',
    });
  }
}

function buildCustomerPayload(row: NormalizedCustomerRow) {
  return {
    type: row.type,
    company_name: row.company_name,
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    phone: row.phone,
    ...pickPhoneKindFields(row),
    vat_id: row.vat_id,
    address_street: row.address_street,
    address_zip: row.address_zip,
    address_city: row.address_city,
    address_country: row.address_country,
    ...(row.labor_price_group_code
      ? { labor_price_group_code: row.labor_price_group_code }
      : {}),
    ...(row.bill_to_external_id
      ? { bill_to_external_id: row.bill_to_external_id }
      : {}),
    ...(row.has_deferred_bill_to_dependents
      ? { has_deferred_bill_to_dependents: true }
      : {}),
    ...(row.custom_fields ? { custom_fields: row.custom_fields } : {}),
    ...pickTermsFields(row),
    ...(row.legacy_restricted !== undefined
      ? { legacy_restricted: row.legacy_restricted }
      : {}),
    ...(row.legacy_restricted_reason !== undefined
      ? { legacy_restricted_reason: row.legacy_restricted_reason }
      : {}),
    ...(row.privacy_objection ? { privacy_objection: true } : {}),
    ...(row.mail_stop ? { mail_stop: true } : {}),
  };
}

export function recordsEqual(
  existing: Record<string, unknown>,
  desired: Record<string, unknown>,
  fillEmptyOnly: boolean,
): boolean {
  for (const [key, value] of Object.entries(desired)) {
    const current = existing[key];
    if (key === 'custom_fields') {
      if (!areCustomFieldsEqual(current, value, fillEmptyOnly)) {
        return false;
      }
      continue;
    }
    if (fillEmptyOnly) {
      if (
        isEmpty(formatComparable(current)) &&
        !isEmpty(formatComparable(value))
      ) {
        return false;
      }
      continue;
    }
    const normalizedCurrent = formatComparable(current);
    const normalizedDesired = formatComparable(value);
    if (normalizedCurrent !== normalizedDesired) {
      return false;
    }
  }
  return true;
}

/**
 * The stored customers the row may adopt by its e-mail: same name (or none) and not known under another
 * customer number of the source, which always decides.
 */
function adoptableHolders(
  row: NormalizedCustomerRow,
  holders: StoredEmailHolder[],
  context: CustomerMatchContext,
): StoredEmailHolder[] {
  return holders.filter((holder) => {
    const externalId = context.externalIdByEntityId?.get(holder.id);
    return (
      (!externalId || externalId === row.external_id) &&
      !hasOtherName(holder.record as NormalizedCustomerRow, row)
    );
  });
}

/** The customer this row takes over by e-mail; several possible ones are never picked from (AUT-4311). */
function matchByEmail(
  row: NormalizedCustomerRow,
  holders: StoredEmailHolder[],
  context: CustomerMatchContext,
): { entityId: string | null; ambiguous: boolean } {
  const [first, ...others] = adoptableHolders(row, holders, context);
  if (!first) {
    return { entityId: null, ambiguous: false };
  }
  context.matchedByEmailInFile ??= new Set();
  if (others.length > 0 || context.matchedByEmailInFile.has(first.id)) {
    return { entityId: null, ambiguous: true };
  }
  context.matchedByEmailInFile.add(first.id);
  return { entityId: first.id, ambiguous: false };
}

/**
 * The one other customer the Inhaber may still declare the same as a new row: the only stored holder of
 * the address. Without a stored one, an earlier row of another name is named for information.
 */
function findOtherEmailHolder(
  row: NormalizedCustomerRow,
  holders: StoredEmailHolder[],
  context: CustomerMatchContext,
): CustomerEmailMatch | null {
  const [only, ...more] = holders;
  if (only) {
    const holder = only.record as NormalizedCustomerRow;
    return more.length === 0 && hasOtherName(holder, row)
      ? {
          name: customerDisplayName(holder),
          external_id: context.externalIdByEntityId?.get(only.id) ?? null,
          email: row.email!,
          customer_id: only.id,
          selectable: true,
        }
      : null;
  }
  const inFile = context.emailHoldersInFile.get(row.email!);
  return inFile && inFile.nameKey !== customerNameKey(row)
    ? {
        name: inFile.name,
        external_id: inFile.external_id,
        email: row.email!,
        customer_id: null,
        selectable: false,
      }
    : null;
}

/** A shared e-mail is kept and reported; a new row also carries who else holds it. */
function sharedEmailFields(
  row: NormalizedCustomerRow,
  entityId: string | null,
  holders: StoredEmailHolder[],
  context: CustomerMatchContext,
  warnings: ImportRowIssue[],
): {
  email_match?: CustomerEmailMatch;
  name_change?: { from: string; to: string };
} {
  if (!row.email) {
    return {};
  }
  const shared =
    holders.some((holder) => holder.id !== entityId) ||
    context.emailHoldersInFile.has(row.email);
  if (!shared) {
    return {};
  }
  warnings.push(emailInUseWarning());
  // An erased record is not offered as "same customer".
  const offered = holders.filter(
    (holder) => !context.erasedCustomerIds?.has(holder.id),
  );
  const match = entityId ? null : findOtherEmailHolder(row, offered, context);
  if (!match) {
    return {};
  }
  return match.selectable
    ? {
        email_match: match,
        name_change: { from: match.name, to: customerDisplayName(row) },
      }
    : { email_match: match };
}

function claimEmail(
  row: NormalizedCustomerRow,
  context: CustomerMatchContext,
): void {
  if (!row.email || context.emailHoldersInFile.has(row.email)) {
    return;
  }
  context.emailHoldersInFile.set(row.email, {
    nameKey: customerNameKey(row),
    name: customerDisplayName(row),
    external_id: row.external_id,
  });
}

function ambiguousMatchResult(
  rowNo: number,
  row: NormalizedCustomerRow,
  warnings: ImportRowIssue[],
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.ERROR,
    entity_id: null,
    errors: [
      {
        code: IMPORT_ERROR_CODES.CUSTOMER_MATCH_AMBIGUOUS,
        message: 'E-mail and name fit more than one customer or row',
        field: 'email',
      },
    ],
    warnings,
    normalized: null,
  };
}

/** Only an update that really writes the e-mail makes a later row share it. */
function claimWrittenEmail(
  row: NormalizedCustomerRow,
  existing: Record<string, unknown> | undefined,
  options: ImportJobOptions,
  context: CustomerMatchContext,
): void {
  if (!(options.fill_empty_only && existing?.email)) {
    claimEmail(row, context);
  }
}

/** No values from the file and no new customer: the record was erased (AUT-4698). */
function erasedCustomerResult(
  rowNo: number,
  externalId: string,
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: externalId,
    action: ImportRowAction.SKIP,
    entity_id: null,
    errors: [],
    warnings: [
      {
        code: IMPORT_ERROR_CODES.CUSTOMER_ERASED,
        message: 'Erased customer: the row was skipped.',
      },
    ],
    normalized: {
      external_id: externalId,
      skip_reason: IMPORT_ERROR_CODES.CUSTOMER_ERASED,
    },
  };
}

export function planCustomerDryRunRow(
  rowNo: number,
  row: NormalizedCustomerRow,
  context: CustomerMatchContext,
  options: ImportJobOptions,
  warnings: ImportRowIssue[],
): DryRunRowResult {
  if (row.gdpr_skip) {
    return {
      row_no: rowNo,
      external_id: row.external_id || null,
      action: ImportRowAction.SKIP,
      entity_id: null,
      errors: [],
      warnings: [...warnings, row.gdpr_skip],
      normalized: {
        external_id: row.external_id || null,
        skip_reason: row.gdpr_skip.code,
      },
    };
  }

  const priorExternalRow = context.externalIdSeenInFile.get(row.external_id);
  if (priorExternalRow !== undefined && priorExternalRow !== rowNo) {
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.ERROR,
      entity_id: null,
      errors: [
        {
          code: IMPORT_ERROR_CODES.DUPLICATE_EXTERNAL_ID_IN_FILE,
          message: `Duplicate external_id in file (first seen on row ${priorExternalRow})`,
          field: 'external_id',
        },
      ],
      warnings,
      normalized: null,
    };
  }
  context.externalIdSeenInFile.set(row.external_id, rowNo);

  const payload = buildCustomerPayload(row);
  const mappingEntityId = context.mappingByExternalId.get(row.external_id);
  let entityId: string | null = mappingEntityId ?? null;
  let matchedBy: 'external_id' | 'email' | null = mappingEntityId
    ? 'external_id'
    : null;

  const holders = row.email
    ? (context.customerByEmail.get(row.email) ?? [])
    : [];
  if (!entityId && row.email) {
    const match = matchByEmail(row, holders, context);
    if (match.ambiguous) {
      return ambiguousMatchResult(rowNo, row, warnings);
    }
    if (match.entityId) {
      entityId = match.entityId;
      matchedBy = 'email';
    }
  }
  if (entityId && context.erasedCustomerIds?.has(entityId)) {
    return erasedCustomerResult(rowNo, row.external_id);
  }
  const sharedEmail = sharedEmailFields(
    row,
    entityId,
    holders,
    context,
    warnings,
  );
  if (!entityId) {
    const nameKey = customerNameKey(row);
    if (!sharedEmail.email_match && context.duplicateNameKeys.has(nameKey)) {
      warnings.push({
        code: 'IMPORT_POSSIBLE_DUPLICATE',
        message: 'A row or existing record may be a duplicate by name',
      });
    }
    claimEmail(row, context);
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.CREATE,
      entity_id: null,
      errors: [],
      warnings,
      normalized: {
        ...payload,
        ...sharedEmail,
        external_id: row.external_id,
      },
    };
  }

  const normalized = { ...payload, external_id: row.external_id };

  const existing =
    context.customerById.get(entityId) ??
    (matchedBy === 'email'
      ? holders.find((holder) => holder.id === entityId)?.record
      : undefined);

  const updateExisting = options.update_existing === true;
  const comparablePayload = customerComparableForUpdate(payload);

  if (!updateExisting) {
    if (
      existing &&
      !writesNothing(existing, comparablePayload, {
        ...options,
        fill_empty_only: false,
      })
    ) {
      warnings.push({
        code: 'IMPORT_EXISTING_NOT_UPDATED',
        message: 'Existing customer matched but update_existing is false',
      });
    }
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.SKIP,
      entity_id: entityId,
      errors: [],
      warnings,
      normalized,
    };
  }

  warnOnKeptBlock(existing, payload, warnings);
  warnOnFullPhones(existing, payload, options, warnings);
  if (existing) {
    if (writesNothing(existing, comparablePayload, options)) {
      return {
        row_no: rowNo,
        external_id: row.external_id,
        action: ImportRowAction.SKIP,
        entity_id: entityId,
        errors: [],
        warnings,
        normalized,
      };
    }
  }

  claimWrittenEmail(row, existing, options, context);

  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.UPDATE,
    entity_id: entityId,
    errors: [],
    warnings,
    normalized: {
      ...normalized,
      ...(options.fill_empty_only ? {} : customerNameChange(existing, row)),
    },
  };
}
