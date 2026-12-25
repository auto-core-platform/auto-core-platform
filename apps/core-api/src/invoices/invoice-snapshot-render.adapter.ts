import { readDocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';
import { descriptionWithTaxReason } from './invoice-tax-reason.js';
import { isInvoiceSnapshotV2 } from './invoice-snapshot-v2.validation.js';

export function toRenderableInvoiceSnapshot(
  snapshot: unknown,
  invoiceNumber: string | null,
  invoiceId: string,
): InvoiceSnapshot | null {
  if (!isInvoiceSnapshotV2(snapshot)) {
    return null;
  }

  const localeFields = readDocumentSnapshotLocaleFields(snapshot);

  return {
    id: invoiceId,
    invoice_number: invoiceNumber,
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
    ...(snapshot.in_kind_offset
      ? { in_kind_offset: snapshot.in_kind_offset }
      : {}),
    ...(snapshot.deposit_paid ? { deposit_paid: snapshot.deposit_paid } : {}),
    customer: snapshot.customer,
    ...(snapshot.ordering_customer
      ? { ordering_customer: snapshot.ordering_customer }
      : {}),
    vehicle: snapshot.vehicle,
    items: snapshot.items.map((item) => ({
      description: descriptionWithTaxReason(item.description, item.tax_reason),
      quantity: item.quantity,
      unit_price: item.unit_price,
      tax_rate: item.tax_rate,
      line_discount_type: item.line_discount_type,
      line_discount_value: item.line_discount_value,
      line_total: item.net,
      revenue_group_name: item.revenue_group_name,
    })),
    snapshot_created_at: snapshot.snapshot_created_at,
    schema_version: 2,
    template_version: snapshot.template_version,
    ...(snapshot.branding ? { branding: snapshot.branding } : {}),
    seller: snapshot.seller,
    supply_date_from: snapshot.supply_date_from,
    supply_date_to: snapshot.supply_date_to,
    payment_terms: snapshot.payment_terms,
    currency: snapshot.currency,
    ...(snapshot.tax_mode === 'MARGIN_SCHEME'
      ? {}
      : { tax_breakdown: snapshot.tax_breakdown }),
    ...(localeFields ?? {}),
  };
}
