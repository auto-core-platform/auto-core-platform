import { readDocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import { presentPassThrough } from '../invoices/invoice-pass-through.js';
import type { CreditNoteSnapshotV2 } from './credit-note-snapshot.js';
import {
  pickDocumentReferences,
  pickLineReferences,
} from '../invoices/invoice-document-references.helpers.js';
import type { InvoiceSnapshot } from '../invoices/invoice-snapshot.js';

function isCreditNoteSnapshotV2(value: unknown): value is CreditNoteSnapshotV2 {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    record.schema_version === 2 &&
    record.document_kind === 'CREDIT_NOTE' &&
    typeof record.credit_title === 'string' &&
    typeof record.original_document === 'object' &&
    record.original_document !== null
  );
}

/** With deliveries the lines are printed under them, as on a collective invoice. */
const deliveryFields = ({
  deliveries,
}: CreditNoteSnapshotV2): Pick<
  InvoiceSnapshot,
  'schema_version' | 'deliveries'
> => (deliveries ? { schema_version: 3, deliveries } : { schema_version: 2 });

export function toRenderableCreditNoteSnapshot(
  snapshot: unknown,
  creditNumber: string | null,
  creditNoteId: string,
): InvoiceSnapshot | null {
  if (!isCreditNoteSnapshotV2(snapshot)) {
    return null;
  }

  const localeFields = readDocumentSnapshotLocaleFields(snapshot);

  const record = snapshot as Record<string, unknown>;
  const templateVersion =
    record.template_version === 'invoice-brand-v1'
      ? ('invoice-brand-v1' as const)
      : undefined;
  const branding =
    record.branding && typeof record.branding === 'object'
      ? (record.branding as InvoiceSnapshot['branding'])
      : undefined;

  return {
    id: creditNoteId,
    invoice_number: creditNumber,
    date: `${snapshot.date}T00:00:00.000Z`,
    due_date: `${snapshot.due_date}T00:00:00.000Z`,
    total_net: snapshot.total_net,
    total_tax: snapshot.total_tax,
    total_gross: snapshot.total_gross,
    ...(snapshot.rounding_amount
      ? { rounding_amount: snapshot.rounding_amount }
      : {}),
    notes: snapshot.notes,
    tax_mode: snapshot.tax_mode,
    ...(snapshot.tax_case
      ? { tax_case: { legal_text: snapshot.tax_case.legal_text } }
      : {}),
    customer: snapshot.customer,
    vehicle: snapshot.vehicle,
    ...pickDocumentReferences(snapshot),
    items: snapshot.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unit_price,
      tax_rate: item.tax_rate,
      line_discount_type: item.line_discount_type,
      line_discount_value: item.line_discount_value,
      line_total: item.net,
      revenue_group_name: item.revenue_group_name,
      ...pickLineReferences(item),
      ...(item.delivery_id ? { delivery_id: item.delivery_id } : {}),
    })),
    snapshot_created_at: snapshot.snapshot_created_at,
    ...deliveryFields(snapshot),
    ...(templateVersion ? { template_version: templateVersion } : {}),
    ...(branding ? { branding } : {}),
    seller: snapshot.seller,
    supply_date_from: snapshot.supply_date_from,
    supply_date_to: snapshot.supply_date_to,
    payment_terms: snapshot.payment_terms,
    currency: snapshot.currency,
    ...(snapshot.tax_mode === 'MARGIN_SCHEME'
      ? {}
      : presentPassThrough(snapshot)),
    document_kind: 'CREDIT_NOTE',
    credit_title: snapshot.credit_title,
    ...(record.reversed_credit_note
      ? {
          reversed_credit_note:
            record.reversed_credit_note as InvoiceSnapshot['reversed_credit_note'],
        }
      : {}),
    original_document: snapshot.original_document,
    ...(localeFields ?? {}),
  };
}
