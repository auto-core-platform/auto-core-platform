import { Prisma } from '@prisma/client';
import { summarizeInvoiceDiscount } from './invoice-discount-summary.js';
import { presentPassThrough } from './invoice-pass-through.js';
import { readDocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';
import {
  pickDocumentReferences,
  pickLineReferences,
} from './invoice-document-references.helpers.js';
import { descriptionWithTaxReason } from './invoice-tax-reason.js';
import { isInvoiceSnapshotV2 } from './invoice-snapshot-v2.validation.js';

/** With the discount hidden the unit price is line net ÷ quantity, up to four decimals; the line total stays. */
function printedPrice(
  item: {
    quantity: string;
    unit_price: string;
    net: string;
    line_discount_type: InvoiceSnapshot['items'][number]['line_discount_type'];
    line_discount_value: InvoiceSnapshot['items'][number]['line_discount_value'];
  },
  hideDiscount: boolean,
) {
  if (!hideDiscount || !item.line_discount_type) {
    return {
      unit_price: item.unit_price,
      line_discount_type: item.line_discount_type,
      line_discount_value: item.line_discount_value,
    };
  }
  const quantity = new Prisma.Decimal(item.quantity);
  return {
    unit_price: quantity.isZero()
      ? item.unit_price
      : new Prisma.Decimal(item.net)
          .div(quantity)
          .toDecimalPlaces(4)
          .toString(),
    line_discount_type: null,
    line_discount_value: null,
  };
}
import { warrantyClaimsSnapshot } from './invoice-warranty-claims.js';

export type InvoiceRenderOptions = {
  /**
   * A hybrid e-invoice PDF must match its XML: price and discount are printed even if hidden (AUT-4354), and the
   * line totals include the invoice discount, as the XML lines do (AUT-3334).
   */
  showDiscount?: boolean;
};

export function toRenderableInvoiceSnapshot(
  snapshot: unknown,
  invoiceNumber: string | null,
  invoiceId: string,
  { showDiscount = false }: InvoiceRenderOptions = {},
): InvoiceSnapshot | null {
  if (!isInvoiceSnapshotV2(snapshot)) {
    return null;
  }

  const localeFields = readDocumentSnapshotLocaleFields(snapshot);
  const discount = showDiscount
    ? undefined
    : summarizeInvoiceDiscount(snapshot.items);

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
    ...(discount ? { invoice_discount: discount } : {}),
    notes: snapshot.notes,
    tax_mode: snapshot.tax_mode,
    ...(snapshot.in_kind_offset
      ? { in_kind_offset: snapshot.in_kind_offset }
      : {}),
    ...(snapshot.deposit_paid ? { deposit_paid: snapshot.deposit_paid } : {}),
    ...(snapshot.tax_case
      ? { tax_case: { legal_text: snapshot.tax_case.legal_text } }
      : {}),
    ...(snapshot.down_payment ? { down_payment: true } : {}),
    customer: snapshot.customer,
    ...(snapshot.ordering_customer
      ? { ordering_customer: snapshot.ordering_customer }
      : {}),
    ...(snapshot.payer_reference
      ? { payer_reference: snapshot.payer_reference }
      : {}),
    ...warrantyClaimsSnapshot(snapshot.warranty_claims),
    ...pickDocumentReferences(snapshot),
    vehicle: snapshot.vehicle,
    items: snapshot.items.map((item) => {
      const net = discount
        ? (item.net_before_invoice_discount ?? item.net)
        : item.net;
      return {
        description: descriptionWithTaxReason(
          item.description,
          item.tax_reason,
        ),
        quantity: item.quantity,
        ...printedPrice(
          { ...item, net },
          !showDiscount && snapshot.hide_parts_discount === true,
        ),
        tax_rate: item.tax_rate,
        line_total: net,
        revenue_group_name: item.revenue_group_name,
        ...(item.is_fixed_price ? { is_fixed_price: true } : {}),
        ...(item.is_free_of_charge ? { is_free_of_charge: true } : {}),
        ...pickLineReferences(item),
        ...(item.warranty_claim_id
          ? { warranty_claim_id: item.warranty_claim_id }
          : {}),
        ...(item.nova_details ? { nova_details: item.nova_details } : {}),
      };
    }),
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
      : presentPassThrough(snapshot)),
    ...(localeFields ?? {}),
  };
}
