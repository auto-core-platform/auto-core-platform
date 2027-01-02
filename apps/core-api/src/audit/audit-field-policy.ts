import { maskBic, maskIban } from '../vendor/vendor-bank.js';

/**
 * Field policy of audit rows (AUT-2667).
 *
 * Default-deny: an entity type with no entry logs only identifier columns (`id`, `*_id`), field names and a marker.
 * - `AUDIT_FIELD_ALLOWLIST`: models with personal data; only the listed fields (plus IDs) keep their value.
 * - `AUDIT_MASKED_FIELDS`: listed fields keep a masked value instead of the raw one.
 * - `AUDIT_FULL_ROW_ENTITY_TYPES`: explicit opt-in to full rows, optionally minus `AUDIT_DENIED_FIELDS`.
 * Every value that is not kept is replaced by `AUDIT_OMITTED_MARKER`; the field name stays.
 */

export const AUDIT_OMITTED_MARKER = '[OMITTED]';

export type AuditFieldPolicyTables = {
  allowlist: Readonly<Record<string, readonly string[]>>;
  denied: Readonly<Record<string, readonly string[]>>;
  full: ReadonlySet<string>;
  masked: Readonly<
    Record<string, Readonly<Partial<Record<string, (v: unknown) => unknown>>>>
  >;
};

const TIMESTAMPS = ['createdAt', 'updatedAt'] as const;

export const AUDIT_FIELD_ALLOWLIST: Readonly<
  Record<string, readonly string[]>
> = {
  // AUT-4239: the texts, IP address and user agent of a distance contract are not logged.
  WorkshopDistanceContract: ['withdrawn_at'],
  /** AUT-2729: setup values only. The key and its envelope are never part of an audit payload. */
  AutosignConnection: [
    'site_ids',
    'base_url',
    'api_user_id',
    'legal_entity_id',
    'avv_confirmed_by_user_id',
    'api_key_changed_at',
    'enabled',
    'enabled_kinds',
    'default_client_id_by_site',
    'initiator_name',
    'initiator_address',
    'avv_confirmed_at',
    'retired_at',
    // AUT-2731: pause and resume by the health service; reasons are stable codes.
    'paused_at',
    'paused_reason',
  ],
  /** AUT-2738: the retention purge audits the object keys it removed (tenant and request ids only); no signee data. */
  SignatureRequest: ['signed_pdf_key', 'evidence_key'],
  /** AUT-3594: only the asking price of an advert; its texts stay out. */
  VehicleListing: ['price_gross_eur'],
  /** AUT-2732: ids, text versions and the PDF hash; never the PDF bytes or the manifest texts. */
  PrivacyDeclarationTemplateVersion: [
    'template_id',
    'version_number',
    'status',
    'requires_resign',
    'notice_text_version',
    'consent_text_version',
    'pdf_file_name',
    'pdf_sha256',
    'published_at',
    'retired_at',
  ],
  /** AUT-3987: notes and damage texts can name the driver; the log keeps state, times and readings. */
  LoanerBooking: [
    'status',
    'planned_from',
    'planned_to',
    'handed_over_at',
    'returned_at',
    'odometer_out',
    'odometer_in',
    'fuel_out',
    'fuel_in',
    'driver_licence_checked',
    'agreed_daily_rate_cents',
    ...TIMESTAMPS,
  ],
  /** AUT-2665: ids, enums, flags, numbers and timestamps only; name, contact, address, VAT id, notes and custom fields stay out. */
  Customer: [
    'type',
    'block_level',
    'contact_email_ok',
    'preferred_language',
    'legacy_restricted_at',
    'payment_terms_days',
    'payment_mode',
    'counter_collective_billing',
    'credit_limit',
    'parts_discount_percent',
    'erasure_requested_at',
    'erasure_response_due_at',
    'erasure_response_completed_at',
    'mail_stop',
    'privacy_objection',
    ...TIMESTAMPS,
  ],
  LeaveRequest: [
    'start_on',
    'end_on',
    'status',
    'leave_type',
    'minutes_charged',
    'day_part',
    'decided_at',
    ...TIMESTAMPS,
  ],
  Vendor: [
    // AUT-3702: id of the phone confirmation of an IBAN change; its name stays in its own table.
    'bank_confirmation_id',
    'is_active',
    'payment_term_days',
    'skonto_days',
    'skonto_percent',
    'default_cost_type',
    'delivery_lead_days',
    'order_cutoff_time',
    // AUT-3726: business numbers, so the vendor history can show what changed.
    'account_number',
    'own_customer_number',
    ...TIMESTAMPS,
  ],
  Employee: [
    'role',
    'is_active',
    'sort_order',
    'hired_on',
    'leave_service_from',
    'annual_leave_minutes',
    ...TIMESTAMPS,
  ],
  TenantMember: [
    'role',
    'is_active',
    'scope_epoch',
    'demo_access_expires_at',
    'is_owner',
    'is_demo',
    'authorization_version',
    'can_collect_payment',
    'can_approve_dunning',
    ...TIMESTAMPS,
  ],
  VehicleParty: ['role', 'valid_from', 'valid_to', 'source', ...TIMESTAMPS],
  /** AUT-4601: the split and the state of an open loan; bank and contract number stay in the record. */
  VehiclePurchaseLoan: [
    'amount',
    'valid_until',
    'papers_received_on',
    ...TIMESTAMPS,
  ],
  /** AUT-2656: title and mechanic notes are free text; the log keeps state and ordering, the title is read live. */
  WorkshopTask: [
    'status',
    'cost_bearer',
    'scheduled_date',
    'sequence',
    'position',
    'line_items_version',
    ...TIMESTAMPS,
  ],
  /** AUT-2656: description, item number and request/fitment texts stay out; the line's description is read live. */
  WorkshopTaskLineItem: [
    'type',
    'position',
    'part_execution_status',
    'quantity',
    'unit_price',
    'gross_unit_price',
    'tax_rate',
    'cost_price_est',
    'hourly_rate_snapshot',
    'standard_aw',
    'standard_time_source',
    'actual_hours',
    'internal_cost_rate',
    'stock_prep_cost',
    'deferred_part_reservation',
    'pick_excluded',
    'cost_bearer',
    'customer_share_pct',
    'free_of_charge',
    'fitment_confirmed_at',
    ...TIMESTAMPS,
  ],
  /** AUT-4521: structured values of a task; its free text is never part of an audit payload. */
  StaffTask: [
    'status',
    'kind',
    'priority',
    'due_on',
    'due_time',
    'assignee_role',
    'result',
    'call_attempts',
  ],
  /** AUT-2656: times and pause reason; the pause note is free text. */
  LaborEntry: ['started_at', 'ended_at', 'pause_reason', ...TIMESTAMPS],
  /** Reservation journal of a stock vehicle: IDs and structured values; the note is only a marker. */
  VehicleReservation: [
    'reserved_until',
    'deposit',
    'deposit_resolution',
    'event',
    'note_changed',
  ],
  /** AUT-4301: what happened to the file and what a person confirmed; nothing out of the file. */
  SupplierEInvoiceReceipt: ['event', 'confirmations'],
};

/** Masks a string value; anything else (an object or array hiding the value) becomes the marker. */
const maskString =
  (mask: (value: string) => string) =>
  (value: unknown): unknown =>
    typeof value === 'string' ? mask(value) : AUDIT_OMITTED_MARKER;

/** The vendor bank history (AUT-1828) needs a change trail; the log keeps only the masked form. */
export const AUDIT_MASKED_FIELDS: AuditFieldPolicyTables['masked'] = {
  Vendor: { iban: maskString(maskIban), bic: maskString(maskBic) },
  // Free text of the reservation note never reaches the log: a set note shows as the marker, null stays null.
  VehicleReservation: { note: () => AUDIT_OMITTED_MARKER },
  // AUT-4285: the audit log never stores custom field values; the rest of the snapshot is kept.
  Invoice: {
    snapshot: (value) =>
      isRecord(value) && 'custom_field_blocks' in value
        ? { ...value, custom_field_blocks: AUDIT_OMITTED_MARKER }
        : value,
  },
  // AUT-2819: no column, the erasure request journals that it locked marketing. Only the flag itself is kept.
  Customer: {
    marketing_locked: (value) =>
      typeof value === 'boolean' ? value : AUDIT_OMITTED_MARKER,
  },
};

/** Explicit opt-in to full rows (unchanged behaviour, not a statement that the rows are free of personal data). Everything else is IDs only. */
export const AUDIT_FULL_ROW_ENTITY_TYPES: ReadonlySet<string> = new Set([
  // Prisma models audited by the extension
  'Vehicle',
  'CatalogItem',
  'PurchaseOrder',
  'PurchaseOrderItem',
  'PurchaseInvoice',
  'PurchaseInvoiceItem',
  'PurchaseInvoiceLine',
  'PurchaseInvoicePayment',
  'VendorCreditNote',
  'VehiclePurchasePayment',
  'VehicleDeposit',
  'SalesOrder',
  'SalesOrderItem',
  'Invoice',
  'InvoiceItem',
  // ADR-0034 §4: before and after permission and assignment sets; ids and role names only.
  'TenantRole',
  'TenantMemberRoleAssignment',
  // Written by the credit note service with business columns only (no document snapshot).
  'CreditNote',
  'WorkshopOrder',
  'WorkshopCheckIn',
  'WorkshopRepairOrder',
  'RepairOrderTermsVersion',
  'WorkshopEstimate',
  'WorkshopEstimateVersion',
  'WorkshopEstimateOverrun',
  'WorkshopMedia',
  'Bay',
  'RevenueGroup',
  'StorageLocation',
  'Brand',
  'FinanceSettings',
  'CostBearerPayer',
  'WarrantyBrandSetting',
  'DunningLevel',
  'LaborCategory',
  'LaborPriceGroup',
  'PartsGroup',
  'PartsPriceList',
  'PartsPriceGroup',
  'PartsPriceRule',
  'LaborRate',
  'VehiclePurchase',
  'VehicleOrder',
  'VehicleSale',
  'VehicleSaleLine',
  'VehicleSaleFinancing',
  'VehicleLedgerEntry',
  'VehicleNovaEntry',
  'VehicleMedia',
  'VehicleDocument',
  'VehicleInspectionRecord',
  'PickerlContactLog',
  'VehicleMileageEntry',
  'PickerlHiddenVehicle',
  'WorkshopOpeningHour',
  'WorkshopHoliday',
  'LegalEntity',
  'Site',
  'SiteMembership',
  'CatalogProviderSettings',
  'CatalogOemConcern',
  'VehicleMakeAlias',
  'EmployeeLeaveBalance',
  'EmployeeLeaveCarryover',
  'EmployeeLeaveForfeiture',
  'EmployeeLeaveReminder',
  'EmployeeWorkSchedule',
  'EmployeeProductivity',
  'PartsReservation',
  'PartsRequisition',
  'PartsRequisitionLine',
  'LoanerVehicle',
  'StockTransfer',
  'MarginRule',
  'LegalEntityAccountingProfile',
  // other entity types written through recordTenantMutation, the import writer and the import undo
  'AccountingExport',
  'AgentPolicyRule',
  'AttendanceEvent',
  // AUT-3001: office correction of clocked task time (old and new time, reason; no personal data)
  'LaborEntryCorrection',
  'CustomerDunningBlock',
  'InvoiceDunningState',
  'DunningNotice',
  'BankExportBatch',
  'BankTransaction',
  'CATALOG_ITEM',
  'CustomFieldDefinition',
  'CustomerConsent',
  'CustomerNote',
  'CustomerPrivacyNoticeReceipt',
  'DocumentBrandAsset',
  'FollowUpEntry',
  'INVENTORY_COUNT',
  'ImportJob',
  'NotificationOutbox',
  'SUPPLIER_PRICE_LIST',
  'TYRE_SET',
  'TyreSet',
  'Tenant',
  'TenantApiKey',
  'VehicleNotice',
  'WarrantyApprovalRequest',
  'WarrantyClaim',
  'WebhookEndpoint',
  'ScannerIntegration',
  'WorkshopBookingRequest',
  'WorkshopEstimateApproval',
  'LaborOperation',
  'LaborPackage',
  'LaborStandardTime',
  'Part',
  'PART',
  'LABOR_OPERATION',
  'LABOR_STANDARD_TIME',
  'LABOR_PRICE_GROUP',
  'LABOR_PACKAGE',
  'STOCK_OPENING_BALANCE',
  'OPEN_WORKSHOP_ORDER',
  'VEHICLE_STOCK_OPENING',
  'VEHICLE_STOCK_OPENING_COST',
  'LEGACY_SERVICE_ORDER',
  'LEGACY_INVOICE',
  'LEGACY_OPEN_ITEM',
  'LegacyDocument',
  'VEHICLE_DUE_DATE',
  'VEHICLE_NOTICE',
]);

/** Import jobs name their entity type in UPPER_SNAKE; these spellings follow the policy of the model. */
const POLICY_ALIASES: Readonly<Record<string, string>> = {
  CUSTOMER: 'Customer',
  VENDOR: 'Vendor',
  VEHICLE_PARTY: 'VehicleParty',
  VEHICLE: 'Vehicle',
};

/**
 * Full-row entity types minus these columns:
 * - Vehicle: the reference columns are IDs, the free-text reservation note is not. Custom fields can be marked as
 *   personal data, so no value of them is logged (AUT-4647).
 * - WorkshopCheckIn: the signed snapshot holds the customer's contact data and request (AUT-3907), and the signer
 *   name is usually the customer's; `content_sha256` still proves the content.
 * - WorkshopRepairOrder and RepairOrderTermsVersion (AUT-4909): the signed content, PDF and signer name; the terms.
 * - VehicleOrder: the deposit note and the cancel reason are free text about the customer, which an erasure removes.
 * - WorkshopOrder: custom fields, as for Vehicle (AUT-4280).
 */
export const AUDIT_DENIED_FIELDS: Readonly<Record<string, readonly string[]>> =
  {
    Vehicle: ['reservation_note', 'custom_fields'],
    VehicleOrder: ['deposit_note', 'cancel_reason'],
    WorkshopCheckIn: ['snapshot_json', 'signed_by_name'],
    WorkshopRepairOrder: [
      'snapshot_json',
      'pdf',
      'signed_by_name',
      'scan_filename',
    ],
    RepairOrderTermsVersion: ['body_de', 'body_en'],
    WorkshopOrder: ['custom_fields'],
  };

const DEFAULT_TABLES: AuditFieldPolicyTables = {
  allowlist: AUDIT_FIELD_ALLOWLIST,
  denied: AUDIT_DENIED_FIELDS,
  full: AUDIT_FULL_ROW_ENTITY_TYPES,
  masked: AUDIT_MASKED_FIELDS,
};

/**
 * Tables for the rows the Prisma extension writes by itself. AUT-4905: the order's visible history of intake values
 * writes its own rows, so the automatic ones do not repeat the callback number.
 */
export const AUTOMATIC_AUDIT_TABLES: AuditFieldPolicyTables = {
  ...DEFAULT_TABLES,
  denied: {
    ...AUDIT_DENIED_FIELDS,
    // AUT-4909: the waiver reason is free text about the customer; the history reads it from the order, so that an
    // erasure leaves no copy behind in the append-only log.
    WorkshopOrder: [
      'callback_phone',
      'intake_snapshot',
      'repair_order_waiver_reason',
      'custom_fields',
    ],
  },
};

function policyModel(model: string): string {
  return POLICY_ALIASES[model] ?? model;
}

/** Columns ending in `_id` are references, except the VAT identification number. */
const NON_REFERENCE_ID_FIELDS: ReadonlySet<string> = new Set(['vat_id']);

function isIdentifierField(field: string): boolean {
  return (
    field === 'id' ||
    (field.endsWith('_id') && !NON_REFERENCE_ID_FIELDS.has(field))
  );
}

/** True when the entity type's rows are not filtered at all (explicit full-row opt-in). */
function isFullRow(model: string, tables: AuditFieldPolicyTables): boolean {
  return (
    !(model in tables.allowlist) &&
    tables.full.has(model) &&
    !(model in tables.denied)
  );
}

/** True when the entity type's audit rows must carry no name-derived `entity_label`. */
export function isAuditLabelSuppressed(
  model: string,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): boolean {
  const key = policyModel(model);
  return !tables.full.has(key) || key in tables.allowlist;
}

/** Whether the value of `field` may be written to the audit row of `model` (a masked field is kept in masked form). */
export function isAuditFieldAllowed(
  model: string,
  field: string,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): boolean {
  const key = policyModel(model);
  if (tables.masked[key]?.[field]) return true;
  const allowed = tables.allowlist[key];
  if (allowed) return isIdentifierField(field) || allowed.includes(field);
  if (tables.full.has(key)) return !tables.denied[key]?.includes(field);
  return isIdentifierField(field);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function keptValue(
  model: string,
  field: string,
  value: unknown,
  tables: AuditFieldPolicyTables,
): unknown {
  const mask = tables.masked[model]?.[field];
  return mask && value !== null && value !== undefined ? mask(value) : value;
}

/** Replaces the value of every field the policy does not allow by the marker; field names stay. */
export function applyAuditFieldPolicy(
  model: string,
  value: unknown,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): unknown {
  const key = policyModel(model);
  if ((isFullRow(key, tables) && !tables.masked[key]) || !isRecord(value)) {
    return value;
  }
  const result: Record<string, unknown> = {};
  for (const [field, fieldValue] of Object.entries(value)) {
    result[field] = isAuditFieldAllowed(key, field, tables)
      ? keptValue(key, field, fieldValue, tables)
      : AUDIT_OMITTED_MARKER;
  }
  return result;
}

/** Same for a `{ field: { before, after } }` diff; a field entry that is not a before/after pair is replaced whole. */
export function applyAuditFieldPolicyToDiff(
  model: string,
  diff: unknown,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): unknown {
  const key = policyModel(model);
  if ((isFullRow(key, tables) && !tables.masked[key]) || !isRecord(diff)) {
    return diff;
  }
  const result: Record<string, unknown> = {};
  for (const [field, entry] of Object.entries(diff)) {
    const isPair = isRecord(entry) && ('before' in entry || 'after' in entry);
    if (!isAuditFieldAllowed(key, field, tables)) {
      result[field] = isPair
        ? { before: AUDIT_OMITTED_MARKER, after: AUDIT_OMITTED_MARKER }
        : AUDIT_OMITTED_MARKER;
    } else if (isPair) {
      result[field] = {
        before: keptValue(key, field, entry.before, tables),
        after: keptValue(key, field, entry.after, tables),
      };
    } else {
      result[field] = keptValue(key, field, entry, tables);
    }
  }
  return result;
}
