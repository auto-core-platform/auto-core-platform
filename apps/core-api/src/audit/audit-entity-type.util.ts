/**
 * Some writers log a type in UPPER_SNAKE (`CATALOG_ITEM`) while the audit extension logs the Prisma model name
 * (`CatalogItem`). For the type filter they are one type: canonical name -> every spelling found in audit_logs.
 */
const ENTITY_TYPE_SPELLINGS: Readonly<Record<string, readonly string[]>> = {
  // Import undo writes the job's import entity type (`VENDOR`, `TYRE_SET`, ...) as the stored type.
  CatalogItem: ['CatalogItem', 'CATALOG_ITEM'],
  Customer: ['Customer', 'CUSTOMER'],
  InventoryCount: ['InventoryCount', 'INVENTORY_COUNT'],
  LaborOperation: ['LaborOperation', 'LABOR_OPERATION'],
  LaborPackageVersion: ['LaborPackageVersion', 'LABOR_PACKAGE'],
  LaborPriceGroup: ['LaborPriceGroup', 'LABOR_PRICE_GROUP'],
  TyreSet: ['TyreSet', 'TYRE_SET'],
  VehicleNotice: ['VehicleNotice', 'VEHICLE_NOTICE'],
  VehicleParty: ['VehicleParty', 'VEHICLE_PARTY'],
  Vendor: ['Vendor', 'VENDOR'],
  Vehicle: ['Vehicle', 'VEHICLE'],
};

const CANONICAL_BY_SPELLING = new Map(
  Object.entries(ENTITY_TYPE_SPELLINGS).flatMap(([canonical, spellings]) =>
    spellings.map((spelling) => [spelling, canonical] as const),
  ),
);

export const canonicalAuditEntityType = (entityType: string): string =>
  CANONICAL_BY_SPELLING.get(entityType) ?? entityType;

/** All stored spellings that a filter on this type has to match. */
export const auditEntityTypeSpellings = (entityType: string): string[] => [
  ...(ENTITY_TYPE_SPELLINGS[canonicalAuditEntityType(entityType)] ?? [
    entityType,
  ]),
];

/** Distinct canonical types, sorted. */
export const canonicalAuditEntityTypes = (entityTypes: string[]): string[] =>
  [...new Set(entityTypes.map(canonicalAuditEntityType))].sort();

/**
 * Types that services write to the audit log by hand, next to the models the audit extension covers
 * (`AUDITED_MODELS`). Together they are the "known" types of `get_entity_history` (AUT-2621).
 */
export const MANUALLY_AUDITED_ENTITY_TYPES: readonly string[] = [
  'VehicleListing',
  'AccountingExport',
  'AccountingManualBooking',
  'AgentPolicyRule',
  'AttendanceEvent',
  'LaborEntryCorrection',
  'BankExportBatch',
  'BankTransaction',
  'CreditNote',
  'CustomerAdvance',
  'CustomFieldDefinition',
  'CustomerConsent',
  'CustomerDunningBlock',
  'CustomerNote',
  'CustomerPrivacyNoticeReceipt',
  'DocumentBrandAsset',
  'FollowUpEntry',
  'ImportJob',
  'InvoiceDunningState',
  'DunningNotice',
  'InventoryCount',
  'LaborFitment',
  'LaborPackageItem',
  'LaborPackageVersion',
  'LaborPriceGroup',
  'PartsGroup',
  'TenantRole',
  'TenantMemberRoleAssignment',
  'PartsPriceList',
  'PartsPriceGroup',
  'PartsPriceRule',
  'LaborOperation',
  'LegacyDocument',
  'NotificationOutbox',
  'AutosignConnection',
  'Payment',
  'PrivacyDeclarationTemplateVersion',
  'ScannerIntegration',
  'SignatureRequest',
  'StaffTask',
  'SupplierEInvoiceReceipt',
  'TenantApiKey',
  'TyreSet',
  'VehicleNotice',
  'VehicleParty',
  'VehicleReservation',
  'WarrantyApprovalRequest',
  'WarrantyClaim',
  'WebhookEndpoint',
  'WorkshopBookingRequest',
  'WorkshopDistanceContract',
  'WorkshopEstimateApproval',
];

/** Every stored spelling (canonical and UPPER_SNAKE) is accepted as `entity_type`; the query matches them all. */
export const AUDIT_ENTITY_TYPE_ALIASES: readonly string[] = Object.values(
  ENTITY_TYPE_SPELLINGS,
).flat();
