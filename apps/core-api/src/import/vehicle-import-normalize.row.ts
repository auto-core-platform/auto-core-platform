import type { ImportJobOptions, ImportRowIssue } from './import.types.js';
import type { NormalizedVehicleRow } from './vehicle-import.types.js';
import {
  isValidVinCheckDigit,
  isValidVinFormat,
  normalizeVin,
  requiresVinCheckDigit,
} from './vin.validation.js';
import { readMappedFirstRegistrationDate } from './import-first-registration-date.util.js';
import { parseVehicleMileage } from './number-parse.util.js';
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

/** `null` is an empty cell (year unknown), `undefined` a value that is no model year. */
function parseYear(raw: string): number | null | undefined {
  if (!raw) {
    return null;
  }
  // Legacy systems often export the model year as month/year.
  const monthYear = /^(?:0?[1-9]|1[0-2])\/(\d{4})$/.exec(raw.trim());
  const parsed = Number.parseInt(monthYear?.[1] ?? raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1900 || parsed > 2100) {
    return undefined;
  }
  return parsed;
}

function readMappedYear(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
): number | null {
  const year = parseYear(cellValue(record, mapping, 'year'));
  if (year !== undefined) {
    return year;
  }
  issues.push({
    code: 'IMPORT_YEAR_INVALID',
    message: 'year must be a valid model year',
    field: 'year',
  });
  return null;
}

function readMappedMileage(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
): number | null {
  const raw = cellValue(record, mapping, 'mileage');
  if (!raw) {
    return null;
  }
  const mileage = parseVehicleMileage(raw);
  if (mileage === null) {
    issues.push({
      code: 'IMPORT_MILEAGE_INVALID',
      message: 'mileage must be a whole number of kilometers from 0 to 5000000',
      field: 'mileage',
    });
  }
  return mileage;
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
  } else if (vin && requiresVinCheckDigit(vin) && !isValidVinCheckDigit(vin)) {
    warnings.push({
      code: 'IMPORT_VIN_CHECK_DIGIT',
      message: 'vin check digit does not validate (imported with warning)',
      field: 'vin',
    });
  }

  const make = cellValue(record, mapping, 'make');
  const model = cellValue(record, mapping, 'model');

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
  const year = readMappedYear(record, mapping, issues);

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

  const mileage = readMappedMileage(record, mapping, issues);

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
      year,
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
