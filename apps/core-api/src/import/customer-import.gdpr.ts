import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { ImportJobOptions, ImportRowIssue } from './import.types.js';

export type CustomerGdprEvaluation = {
  skip?: ImportRowIssue;
  legacyRestricted?: boolean;
  legacyRestrictedReason?: string | null;
  privacyObjection?: boolean;
  mailStop?: boolean;
};

function mappedCell(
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

function isTruthyFlag(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

function parseIsoDateParts(
  value: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function resolveCutoverIsoDate(
  options: ImportJobOptions,
  fallbackToday?: string,
): string {
  if (options.cutover_date && parseIsoDateParts(options.cutover_date)) {
    return options.cutover_date.trim();
  }
  if (fallbackToday && parseIsoDateParts(fallbackToday)) {
    return fallbackToday.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Computes the GDPR inclusion floor (Jan 1 of cutover year - 7) and
 * 3-year restriction threshold (cutover_date - 3 years, clamping Feb 29 -> Feb 28).
 */
export function computeGdprWindows(cutoverDate: string): {
  inclusionFloor: string;
  restrictionThreshold: string;
} {
  const parts = parseIsoDateParts(cutoverDate);
  if (!parts) {
    const today = new Date().toISOString().slice(0, 10);
    return computeGdprWindows(today);
  }
  const inclusionFloor = formatIsoDate(parts.year - 7, 1, 1);
  const clampedDay = parts.month === 2 && parts.day === 29 ? 28 : parts.day;
  const restrictionThreshold = formatIsoDate(
    parts.year - 3,
    parts.month,
    clampedDay,
  );
  return { inclusionFloor, restrictionThreshold };
}

function evaluateGdprActivityWindow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  options: ImportJobOptions,
  fallbackToday?: string,
): {
  skip?: ImportRowIssue;
  legacyRestricted?: boolean;
  legacyRestrictedReason?: string | null;
} {
  const lastActivityRaw = mappedCell(record, mapping, 'last_activity_date');
  const lastActivityParts = lastActivityRaw
    ? parseIsoDateParts(lastActivityRaw)
    : null;
  const lastActivity = lastActivityParts
    ? formatIsoDate(
        lastActivityParts.year,
        lastActivityParts.month,
        lastActivityParts.day,
      )
    : null;
  const hasOpenMatters = isTruthyFlag(
    mappedCell(record, mapping, 'has_open_matters'),
  );
  const { inclusionFloor, restrictionThreshold } = computeGdprWindows(
    resolveCutoverIsoDate(options, fallbackToday),
  );

  if (!hasOpenMatters && (!lastActivity || lastActivity < inclusionFloor)) {
    return {
      skip: {
        code: IMPORT_ERROR_CODES.CUSTOMER_GDPR_INACTIVE,
        message: 'Customer was skipped due to inactivity without open matters.',
        field: 'last_activity_date',
      },
    };
  }

  const legacyRestricted =
    !lastActivity || lastActivity <= restrictionThreshold;
  return {
    legacyRestricted,
    legacyRestrictedReason: legacyRestricted
      ? lastActivity
        ? 'GDPR_INACTIVE_3Y'
        : 'GDPR_OPEN_MATTERS_NO_ACTIVITY'
      : null,
  };
}

export function evaluateCustomerGdprRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  options: ImportJobOptions,
  fallbackToday?: string,
): CustomerGdprEvaluation {
  if (isTruthyFlag(mappedCell(record, mapping, 'anonymized'))) {
    return {
      skip: {
        code: IMPORT_ERROR_CODES.CUSTOMER_ANONYMIZED,
        message: 'Customer is anonymized and was skipped.',
        field: 'anonymized',
      },
    };
  }

  const privacyObjection = isTruthyFlag(
    mappedCell(record, mapping, 'privacy_objection'),
  );
  const mailStop = isTruthyFlag(mappedCell(record, mapping, 'mail_stop'));
  const flags = {
    ...(privacyObjection ? { privacyObjection: true } : {}),
    ...(mailStop ? { mailStop: true } : {}),
  };

  if (
    options.gdpr_activity_filter !== true ||
    (!mapping.last_activity_date && !mapping.has_open_matters)
  ) {
    return flags;
  }

  return {
    ...evaluateGdprActivityWindow(record, mapping, options, fallbackToday),
    ...flags,
  };
}

export function buildGdprSkippedCustomerRow(
  externalId: string,
  skip: ImportRowIssue,
) {
  return {
    external_id: externalId,
    type: 'PRIVATE' as const,
    company_name: null,
    first_name: '-',
    last_name: '-',
    email: null,
    phone: null,
    vat_id: null,
    address_street: null,
    address_zip: null,
    address_city: null,
    address_country: null,
    gdpr_skip: skip,
  };
}

export function gdprNormalizedFields(gdpr: CustomerGdprEvaluation) {
  return {
    ...(gdpr.legacyRestricted !== undefined
      ? { legacy_restricted: gdpr.legacyRestricted }
      : {}),
    ...(gdpr.legacyRestrictedReason !== undefined
      ? { legacy_restricted_reason: gdpr.legacyRestrictedReason }
      : {}),
    ...(gdpr.privacyObjection ? { privacy_objection: true } : {}),
    ...(gdpr.mailStop ? { mail_stop: true } : {}),
  };
}
