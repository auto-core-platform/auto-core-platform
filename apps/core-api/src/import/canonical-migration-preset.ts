import { ImportEntityType } from '@prisma/client';
import { expectedHeadersForFile } from './migration-csv-dictionary.js';
import type { MigrationCsvFileName } from './migration-csv-dictionary.js';

function identityMapping(headers: string[]): Record<string, string> {
  return Object.fromEntries(headers.map((header) => [header, header]));
}

const CUSTOMER_FILE: MigrationCsvFileName = 'customers.csv';
const VEHICLE_FILE: MigrationCsvFileName = 'vehicles.csv';
const LABOR_FILE: MigrationCsvFileName = 'labor_operations.csv';
const PRICE_GROUP_FILE: MigrationCsvFileName = 'labor_price_groups.csv';
const PACKAGE_FILE: MigrationCsvFileName = 'labor_packages.csv';
const STANDARD_TIME_FILE: MigrationCsvFileName = 'labor_standard_times.csv';
const PARTY_FILE: MigrationCsvFileName = 'vehicle_parties.csv';
const DUE_DATE_FILE: MigrationCsvFileName = 'vehicle_due_dates.csv';
const NOTICE_FILE: MigrationCsvFileName = 'vehicle_notices.csv';
const TYRE_SET_FILE: MigrationCsvFileName = 'tyre_sets.csv';
const OPEN_ITEM_FILE: MigrationCsvFileName = 'open_items.csv';
const VENDOR_FILE: MigrationCsvFileName = 'vendors.csv';
const LEGACY_DOCUMENT_FILE: MigrationCsvFileName = 'legacy_documents.csv';
const PART_FILE: MigrationCsvFileName = 'parts.csv';
const STOCK_OPENING_FILE: MigrationCsvFileName = 'stock_opening.csv';

export function buildCanonicalMigrationIdentityMapping(
  entityType: ImportEntityType,
): Record<string, string> {
  if (entityType === ImportEntityType.CUSTOMER) {
    return identityMapping(expectedHeadersForFile(CUSTOMER_FILE));
  }
  if (entityType === ImportEntityType.VEHICLE) {
    const vehicleHeaders = expectedHeadersForFile(VEHICLE_FILE);
    return identityMapping(vehicleHeaders);
  }
  if (entityType === ImportEntityType.LABOR_OPERATION) {
    return identityMapping(expectedHeadersForFile(LABOR_FILE));
  }
  if (entityType === ImportEntityType.LABOR_PRICE_GROUP) {
    return identityMapping(expectedHeadersForFile(PRICE_GROUP_FILE));
  }
  if (entityType === ImportEntityType.LABOR_PACKAGE) {
    return identityMapping(expectedHeadersForFile(PACKAGE_FILE));
  }
  if (entityType === ImportEntityType.LABOR_STANDARD_TIME) {
    return identityMapping(expectedHeadersForFile(STANDARD_TIME_FILE));
  }
  if (entityType === ImportEntityType.VEHICLE_PARTY) {
    return identityMapping(expectedHeadersForFile(PARTY_FILE));
  }
  if (entityType === ImportEntityType.VEHICLE_DUE_DATE) {
    return identityMapping(expectedHeadersForFile(DUE_DATE_FILE));
  }
  if (entityType === ImportEntityType.VEHICLE_NOTICE) {
    return identityMapping(expectedHeadersForFile(NOTICE_FILE));
  }
  if (entityType === ImportEntityType.TYRE_SET) {
    return identityMapping(expectedHeadersForFile(TYRE_SET_FILE));
  }
  if (entityType === ImportEntityType.LEGACY_OPEN_ITEM) {
    return identityMapping(expectedHeadersForFile(OPEN_ITEM_FILE));
  }
  if (entityType === ImportEntityType.VENDOR) {
    return identityMapping(expectedHeadersForFile(VENDOR_FILE));
  }
  if (entityType === ImportEntityType.PART) {
    return identityMapping(expectedHeadersForFile(PART_FILE));
  }
  if (
    entityType === ImportEntityType.LEGACY_INVOICE ||
    entityType === ImportEntityType.LEGACY_SERVICE_ORDER
  ) {
    return identityMapping(expectedHeadersForFile(LEGACY_DOCUMENT_FILE));
  }
  if (entityType === ImportEntityType.STOCK_OPENING_BALANCE) {
    return identityMapping(expectedHeadersForFile(STOCK_OPENING_FILE));
  }
  return {};
}
