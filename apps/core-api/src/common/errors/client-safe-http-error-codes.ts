import {
  PUBLIC_ERROR_CODE_REGISTRY,
  listPublicWireErrorCodes,
  type PublicErrorCodeRegistryEntry,
} from './public-error-code-registry.js';

type ParamListField = 'params' | 'nullableParams' | 'structuredParams';

/** Non-empty param lists by code, read from the registry generated from `catalog/*.json`. */
function paramListsByCode(
  field: ParamListField,
): Partial<Record<string, readonly string[]>> {
  const entries = Object.entries<PublicErrorCodeRegistryEntry>(
    PUBLIC_ERROR_CODE_REGISTRY.codes,
  );
  return Object.fromEntries(
    entries.flatMap(([code, entry]) => {
      const names = entry[field] ?? [];
      return names.length > 0 ? [[code, names] as const] : [];
    }),
  );
}

/**
 * Structured HTTP error codes that are safe to return to API clients in
 * production even when the status is 5xx. These represent intentional,
 * operational gates — not unexpected internal failures. The global filter drops
 * any code that is missing here, also for 4xx statuses.
 *
 * Do not list codes here: they come from the `public` entries of the catalog, see `catalog/README.md`.
 */
export const CLIENT_SAFE_HTTP_ERROR_CODES = new Set<string>(
  listPublicWireErrorCodes(),
);

export type ClientSafeHttpFieldIssue = {
  field: string;
  code?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function sanitizeClientSafeFieldIssues(
  value: unknown,
): ClientSafeHttpFieldIssue[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const issues: ClientSafeHttpFieldIssue[] = [];
  for (const row of value) {
    if (!isRecord(row) || typeof row.field !== 'string') {
      continue;
    }
    const issue: ClientSafeHttpFieldIssue = { field: row.field };
    if (typeof row.code === 'string') {
      issue.code = row.code;
    }
    issues.push(issue);
  }
  return issues.length > 0 ? issues : undefined;
}

const STABLE_FIELD_KEY = /^[a-z][a-z0-9_]{0,63}$/;

/** Stable snake_case field keys only (e.g. `address_street`); anything else is dropped. */
function sanitizeClientSafeFieldKeys(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const keys = value.filter(
    (key): key is string =>
      typeof key === 'string' && STABLE_FIELD_KEY.test(key),
  );
  return keys.length > 0 ? keys : undefined;
}

const CANDIDATE_STRING_KEYS = [
  'id',
  'firstName',
  'lastName',
  'email',
  'phone',
  'blockLevel',
] as const;

/** Existing-customer candidates of a booking accept (AUT-1880): only the listed scalar fields are forwarded. */
function sanitizeClientSafeCustomerCandidates(
  value: unknown,
): Array<Record<string, string | null>> | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows: Array<Record<string, string | null>> = [];
  for (const row of value) {
    if (!isRecord(row) || typeof row.id !== 'string') {
      continue;
    }
    const picked: Record<string, string | null> = {};
    for (const key of CANDIDATE_STRING_KEYS) {
      const field = row[key];
      if (typeof field === 'string' || field === null) {
        picked[key] = field;
      }
    }
    rows.push(picked);
  }
  return rows.length > 0 ? rows : undefined;
}

/** Vehicle of an owner-mismatch conflict (AUT-2330): only the listed scalar fields are forwarded. */
function sanitizeClientSafeConflictVehicle(
  value: unknown,
): Record<string, string | null> | undefined {
  if (!isRecord(value) || typeof value.id !== 'string') {
    return undefined;
  }
  const picked: Record<string, string | null> = { id: value.id };
  for (const key of ['plate', 'label', 'ownerName'] as const) {
    const field = value[key];
    picked[key] = typeof field === 'string' ? field : null;
  }
  return picked;
}

/** Stored tyre sets that block an erasure (AUT-4169): id, number and page link only. */
function sanitizeClientSafeTyreSetLinks(
  value: unknown,
): Array<Record<string, string>> | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows: Array<Record<string, string>> = [];
  for (const row of value) {
    if (
      isRecord(row) &&
      typeof row.id === 'string' &&
      typeof row.number === 'string' &&
      typeof row.href === 'string' &&
      typeof row.siteId === 'string' &&
      typeof row.siteName === 'string'
    ) {
      rows.push({
        id: row.id,
        number: row.number,
        href: row.href,
        siteId: row.siteId,
        siteName: row.siteName,
      });
    }
  }
  return rows.length > 0 ? rows : undefined;
}

/**
 * Structured response fragments (`structuredParams` in the catalog) forwarded for specific client-safe codes. Values
 * are validated before inclusion so operational gates can return field-level guidance without exposing arbitrary internals.
 */
export const CLIENT_SAFE_HTTP_ERROR_STRUCTURED_DETAIL_KEYS =
  paramListsByCode('structuredParams');

/**
 * Body fields (`params` in the catalog), beyond `code` and `message`, that the global filter forwards for a client-safe
 * code. Only IDs, order numbers, timestamps, numeric limits and stable reason keys belong here, and a field is forwarded
 * only when its value is a string or a finite number (sent as text).
 */
export const CLIENT_SAFE_HTTP_ERROR_DETAIL_KEYS = paramListsByCode('params');

/** Allowlisted fields (`nullableParams`) that may also report an explicit null, meaning there is nothing to report. */
const CLIENT_SAFE_HTTP_ERROR_NULLABLE_DETAIL_KEYS =
  paramListsByCode('nullableParams');

export function isClientSafeOperationalHttpError(
  responseBody: Record<string, unknown>,
): boolean {
  const code = responseBody.code;
  return typeof code === 'string' && CLIENT_SAFE_HTTP_ERROR_CODES.has(code);
}

export function pickClientSafeHttpErrorDetails(
  responseBody: Record<string, unknown>,
): Record<string, string | null> {
  return pickClientSafeHttpErrorParams(responseBody);
}

/** Typed `params` object for client-safe codes (allowlisted string fields, plus nullable fields with explicit null). */
export function pickClientSafeHttpErrorParams(
  responseBody: Record<string, unknown>,
): Record<string, string | null> {
  const code = responseBody.code;
  if (typeof code !== 'string' || !CLIENT_SAFE_HTTP_ERROR_CODES.has(code)) {
    return {};
  }

  const params: Record<string, string | null> = {};
  for (const key of CLIENT_SAFE_HTTP_ERROR_DETAIL_KEYS[code] ?? []) {
    const readDetail = allowsNullDetail(code, key)
      ? stringOrNullDetailValue
      : stringDetailValue;
    const topLevel = readDetail(responseBody[key]);
    if (topLevel !== undefined) {
      params[key] = topLevel;
      continue;
    }
    const nested = isRecord(responseBody.params)
      ? readDetail(responseBody.params[key])
      : undefined;
    if (nested !== undefined) {
      params[key] = nested;
    }
  }
  return params;
}

function allowsNullDetail(code: string, key: string): boolean {
  return (
    CLIENT_SAFE_HTTP_ERROR_NULLABLE_DETAIL_KEYS[code]?.includes(key) ?? false
  );
}

/** Strings pass; finite numbers (limits such as `max`) are forwarded as their text (AUT-2584). */
function stringDetailValue(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === 'string' ? value : undefined;
}

function stringOrNullDetailValue(value: unknown): string | null | undefined {
  if (typeof value === 'string' || value === null) {
    return value;
  }
  return undefined;
}

const ALREADY_ORDERED_KEYS = [
  'itemNo',
  'workshopOrderNumber',
  'purchaseOrderId',
  'orderNumber',
] as const;

/** Lines someone else already ordered (AUT-2784): only complete rows with the listed text fields. */
function sanitizeClientSafeAlreadyOrdered(
  value: unknown,
): Array<Record<string, string>> | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows = value.filter(isRecord).flatMap((row) => {
    const picked = ALREADY_ORDERED_KEYS.flatMap((key) =>
      typeof row[key] === 'string' ? [[key, row[key]] as const] : [],
    );
    return picked.length === ALREADY_ORDERED_KEYS.length
      ? [Object.fromEntries(picked)]
      : [];
  });
  return rows.length > 0 ? rows : undefined;
}

const UNBILLED_LINE_KEYS = [
  'description',
  'ordered',
  'billed',
  'missing',
] as const;

/** Order lines an invoice does not bill in full (AUT-4437): only complete rows with the listed text fields. */
function sanitizeClientSafeUnbilledLines(
  value: unknown,
): Array<Record<string, string | null>> | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows = value.filter(isRecord).flatMap((row) => {
    const picked = UNBILLED_LINE_KEYS.flatMap((key) =>
      typeof row[key] === 'string' ? [[key, row[key]] as const] : [],
    );
    const itemNo = typeof row.itemNo === 'string' ? row.itemNo : null;
    return picked.length === UNBILLED_LINE_KEYS.length
      ? [{ ...Object.fromEntries(picked), itemNo }]
      : [];
  });
  return rows.length > 0 ? rows : undefined;
}

const PAYMENT_WARNING_KEYS = [
  'kind',
  'invoiceDate',
  'invoiceId',
  'invoiceNumber',
] as const;

/** Reasons a payment asks back (AUT-3327): only the listed text fields. */
function sanitizeClientSafePaymentWarnings(
  value: unknown,
): Array<Record<string, string>> | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows = value.filter(isRecord).flatMap((row) => {
    if (typeof row.kind !== 'string') return [];
    const picked = PAYMENT_WARNING_KEYS.flatMap((key) =>
      typeof row[key] === 'string' ? [[key, row[key]] as const] : [],
    );
    return [Object.fromEntries(picked)];
  });
  return rows.length > 0 ? rows : undefined;
}

/** Records that keep a field from being printed (AUT-4281): their IDs only. */
function sanitizeClientSafeRecordIds(
  value: unknown,
): Array<{ id: string }> | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows = value
    .filter(isRecord)
    .flatMap((row) => (typeof row.id === 'string' ? [{ id: row.id }] : []));
  return rows.length > 0 ? rows : undefined;
}

/** Catalogue permission ids such as `stock.adjust` (AUT-4919). */
const PERMISSION_ID = /^[a-z_]+(\.[a-z_]+)+$/;

function sanitizeClientSafePermissionIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = value.filter(
    (id): id is string => typeof id === 'string' && PERMISSION_ID.test(id),
  );
  return ids.length > 0 ? ids : undefined;
}

const STRUCTURED_DETAIL_SANITIZERS: Record<
  string,
  ((value: unknown) => unknown) | undefined
> = {
  alreadyOrdered: sanitizeClientSafeAlreadyOrdered,
  field_issues: sanitizeClientSafeFieldIssues,
  missingFields: sanitizeClientSafeFieldKeys,
  paymentWarnings: sanitizeClientSafePaymentWarnings,
  candidates: sanitizeClientSafeCustomerCandidates,
  vehicle: sanitizeClientSafeConflictVehicle,
  tyreSets: sanitizeClientSafeTyreSetLinks,
  unbilledLines: sanitizeClientSafeUnbilledLines,
  printRecords: sanitizeClientSafeRecordIds,
  printTexts: sanitizeClientSafeFieldKeys,
  missingPermissionIds: sanitizeClientSafePermissionIds,
};

export function pickClientSafeHttpErrorStructuredDetails(
  responseBody: Record<string, unknown>,
): Record<string, unknown> {
  const code = responseBody.code;
  if (typeof code !== 'string' || !CLIENT_SAFE_HTTP_ERROR_CODES.has(code)) {
    return {};
  }

  const structured: Record<string, unknown> = {};
  for (const key of CLIENT_SAFE_HTTP_ERROR_STRUCTURED_DETAIL_KEYS[code] ?? []) {
    const sanitized = STRUCTURED_DETAIL_SANITIZERS[key]?.(responseBody[key]);
    if (sanitized) {
      structured[key] = sanitized;
    }
  }
  return structured;
}
