import { isAuditLabelSuppressed } from './audit-field-policy.js';

type LabelRecord = Record<string, unknown>;

const MAX_LABEL_LENGTH = 200;

/**
 * Model -> columns whose values (space-joined) name a record for people: customer name, document number, plate.
 * Vendor and Employee are not listed: the audit field policy keeps names out of audit rows (AUT-2667). Their labels
 * are not stored; showing them when the log is read is tracked in AUT-2656.
 */
const LABEL_FIELDS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  Vehicle: [['plate'], ['make', 'model']],
  CatalogItem: [['sku', 'name']],
  PurchaseOrder: [['order_number']],
  PurchaseInvoice: [['invoice_number']],
  SalesOrder: [['order_number']],
  Invoice: [['invoice_number']],
  CreditNote: [['credit_number']],
  WorkshopOrder: [['order_number']],
  LegalEntity: [['name']],
  Site: [['name']],
  Brand: [['name']],
  Bay: [['name']],
  StorageLocation: [['name']],
  LoanerVehicle: [['display_name']],
  MarginRule: [['name']],
  RevenueGroup: [['name']],
  LaborCategory: [['name']],
};

const asRecord = (value: unknown): LabelRecord | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as LabelRecord)
    : undefined;

const text = (record: LabelRecord, field: string): string | undefined => {
  const value = record[field];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

function labelFromRecord(
  fieldSets: readonly (readonly string[])[],
  record: LabelRecord,
): string | undefined {
  for (const fields of fieldSets) {
    const parts = fields.map((field) => text(record, field));
    if (parts.every((part) => part !== undefined)) return parts.join(' ');
  }
  return undefined;
}

/**
 * Human-readable name of an audited record (customer name, document number), stored on the audit row so the log can be
 * searched by it. The first record that yields a label wins (pass the freshest snapshot first).
 */
export function deriveAuditEntityLabel(
  model: string,
  ...records: unknown[]
): string | null {
  const fieldSets = isAuditLabelSuppressed(model)
    ? undefined
    : LABEL_FIELDS[model];
  if (!fieldSets) return null;
  for (const raw of records) {
    const record = asRecord(raw);
    const label = record ? labelFromRecord(fieldSets, record) : undefined;
    if (label) return label.slice(0, MAX_LABEL_LENGTH);
  }
  return null;
}
