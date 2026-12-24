import { ImportEntityType } from '@prisma/client';
import { expectedHeadersForFile } from './migration-csv-dictionary.js';
import type { MigrationCsvFileName } from './migration-csv-dictionary.js';

function identityMapping(headers: string[]): Record<string, string> {
  return Object.fromEntries(headers.map((header) => [header, header]));
}

const CANONICAL_FILE_BY_ENTITY: Partial<
  Record<ImportEntityType, MigrationCsvFileName>
> = {
  [ImportEntityType.CUSTOMER]: 'customers.csv',
  [ImportEntityType.VEHICLE]: 'vehicles.csv',
  [ImportEntityType.LABOR_OPERATION]: 'labor_operations.csv',
  [ImportEntityType.LABOR_PRICE_GROUP]: 'labor_price_groups.csv',
  [ImportEntityType.LABOR_PACKAGE]: 'labor_packages.csv',
  [ImportEntityType.LABOR_STANDARD_TIME]: 'labor_standard_times.csv',
  [ImportEntityType.VEHICLE_PARTY]: 'vehicle_parties.csv',
  [ImportEntityType.VEHICLE_DUE_DATE]: 'vehicle_due_dates.csv',
  [ImportEntityType.VEHICLE_NOTICE]: 'vehicle_notices.csv',
  [ImportEntityType.TYRE_SET]: 'tyre_sets.csv',
  [ImportEntityType.LEGACY_OPEN_ITEM]: 'open_items.csv',
  [ImportEntityType.OPEN_WORKSHOP_ORDER]: 'open_orders.csv',
  [ImportEntityType.VENDOR]: 'vendors.csv',
  [ImportEntityType.PART]: 'parts.csv',
  [ImportEntityType.LEGACY_INVOICE]: 'legacy_documents.csv',
  [ImportEntityType.LEGACY_SERVICE_ORDER]: 'legacy_documents.csv',
  [ImportEntityType.STOCK_OPENING_BALANCE]: 'stock_opening.csv',
};

export function buildCanonicalMigrationIdentityMapping(
  entityType: ImportEntityType,
): Record<string, string> {
  const file = CANONICAL_FILE_BY_ENTITY[entityType];
  return file ? identityMapping(expectedHeadersForFile(file)) : {};
}
