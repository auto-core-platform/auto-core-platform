import type { ImportJobOptions, ImportRowIssue } from './import.types.js';
import type { NormalizedVehicleRow } from './vehicle-import.types.js';
import {
  isValidVinCheckDigit,
  isValidVinFormat,
  normalizeVin,
} from './vin.validation.js';
import { readMappedFirstRegistrationDate } from './import-first-registration-date.util.js';
import { formatPlateOrNull } from '../vehicle/vehicle-plate.util.js';
import type { CustomFieldsDryRunContext } from './customer-import.logic.js';
import { extractDryRunCustomFields } from './import-custom-fields.util.js';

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

function parseYear(raw: string): number | null {
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1900 || parsed > 2100) {
    return null;
  }
  return parsed;
}

/** Upper bound of a believable odometer reading, well inside the integer column. */
const MAX_PLAUSIBLE_MILEAGE_KM = 5_000_000;

function parseMileage(raw: string, issues: ImportRowIssue[]): number | null {
  if (!raw.trim()) {
    return null;
  }
  const compact = raw.replace(/\s+/g, '');
  // "123.456" groups thousands; parseInt alone would read it as 123.
  const digits = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(compact)
    ? compact.replace(/\./g, '')
    : compact;
  const parsed = Number.parseInt(digits, 10);
  if (Number.isNaN(parsed)) {
    return null;
  }
  if (parsed < 0 || parsed > MAX_PLAUSIBLE_MILEAGE_KM) {
    issues.push({
      code: 'IMPORT_MILEAGE_INVALID',
      message: 'mileage must be between 0 and 5000000',
      field: 'mileage',
    });
    return null;
  }
  return parsed;
}

export function normalizeVehicleRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  options: ImportJobOptions,
  customFieldsContext?: CustomFieldsDryRunContext,
): {
  row: NormalizedVehicleRow | null;
  issues: ImportRowIssue[];
  warnings: ImportRowIssue[];
} {
  const issues: ImportRowIssue[] = [];
  const warnings: ImportRowIssue[] = [];

  const externalId = cellValue(record, mapping, 'external_id');
  if (!externalId) {
    issues.push({
      code: 'IMPORT_EXTERNAL_ID_REQUIRED',
      message: 'external_id is required',
      field: 'external_id',
    });
    return { row: null, issues, warnings };
  }

  const vin = normalizeVin(cellValue(record, mapping, 'vin'));
  const plate = formatPlateOrNull(cellValue(record, mapping, 'plate'));

  if (!vin && !options.allow_missing_vin) {
    issues.push({
      code: 'IMPORT_VIN_REQUIRED',
      message: 'vin is required unless allow_missing_vin is enabled',
      field: 'vin',
    });
  }

  if (vin && !isValidVinFormat(vin)) {
    issues.push({
      code: 'IMPORT_VIN_INVALID',
      message: 'vin must be 17 characters using ISO 3779 charset (no I, O, Q)',
      field: 'vin',
    });
  } else if (vin && !isValidVinCheckDigit(vin)) {
    warnings.push({
      code: 'IMPORT_VIN_CHECK_DIGIT',
      message: 'vin check digit does not validate (imported with warning)',
      field: 'vin',
    });
  }

  const make = cellValue(record, mapping, 'make');
  const model = cellValue(record, mapping, 'model');
  const year = parseYear(cellValue(record, mapping, 'year'));

  if (!make) {
    issues.push({
      code: 'IMPORT_MAKE_REQUIRED',
      message: 'make is required',
      field: 'make',
    });
  }
  if (!model) {
    issues.push({
      code: 'IMPORT_MODEL_REQUIRED',
      message: 'model is required',
      field: 'model',
    });
  }
  if (year === null) {
    issues.push({
      code: 'IMPORT_YEAR_INVALID',
      message: 'year must be a valid model year',
      field: 'year',
    });
  }

  const ownerExternalIdRaw = cellValue(
    record,
    mapping,
    'owner_customer_external_id',
  );
  const ownerExternalId = ownerExternalIdRaw || null;
  const firstRegistrationDate = readMappedFirstRegistrationDate(
    record,
    mapping,
    issues,
    warnings,
  );

  const mileage = parseMileage(cellValue(record, mapping, 'mileage'), issues);

  const customFields = extractDryRunCustomFields(
    record,
    customFieldsContext,
    issues,
  );

  if (issues.length > 0) {
    return { row: null, issues, warnings };
  }

  return {
    row: {
      external_id: externalId,
      vin,
      plate,
      make,
      model,
      year: year!,
      mileage,
      color: cellValue(record, mapping, 'color') || null,
      owner_customer_external_id: ownerExternalId,
      owner_external_id_provided: ownerExternalIdRaw.length > 0,
      key_number: cellValue(record, mapping, 'key_number') || null,
      first_registration_date: firstRegistrationDate,
      ...(customFields ? { custom_fields: customFields } : {}),
    },
    issues,
    warnings,
  };
}
