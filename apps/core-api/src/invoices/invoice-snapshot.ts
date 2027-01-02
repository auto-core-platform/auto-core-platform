import type { SnapshotCustomFieldBlock } from './invoice-snapshot-custom-fields.js';
import type { InvoicePayerReference } from './invoice-payer-reference.helpers.js';
import { descriptionWithTaxReason } from './invoice-tax-reason.js';
import {
  CustomerType,
  InvoiceTaxMode,
  Prisma,
  type Customer,
  type Invoice,
  type InvoiceItem,
  type Vehicle,
} from '@prisma/client';
import type { DocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import type {
  InvoiceSnapshotOrderingCustomer,
  InvoiceSnapshotV2Branding,
  InvoiceSnapshotV2Seller,
  InvoiceSnapshotV2TaxBucket,
} from './invoice-snapshot-v2.js';
import type { InvoiceSnapshotV3Delivery } from './invoice-snapshot-v3.js';

import type { NovaDetails } from './invoice-nova.js';
import type { InvoiceDiscountSummary } from './invoice-discount-summary.js';
import type { InvoiceWarrantyClaim } from './invoice-warranty-claims.js';

export type InvoiceSnapshot = {
  id: string;
  invoice_number: string | null;
  date: string;
  due_date: string;

  total_net: string;
  total_tax: string;
  total_gross: string;
  rounding_amount?: string;
  /** AUT-3334: with it, `line_total` is before the invoice discount. */
  invoice_discount?: InvoiceDiscountSummary;
  /** AUT-4354: the customer sees net unit prices only; e-invoice data keeps price and discount. */
  hide_parts_discount?: true;
  /** AUT-3330: mandatory wording of a tax-free or not taxable document. */
  tax_case?: { legal_text: string };
  notes: string | null;
  tax_mode?: InvoiceTaxMode;

  customer: {
    type: CustomerType;
    company_name: string | null;
    first_name: string;
    last_name: string;
    email: string | null;
    phone: string | null;
    vat_id: string | null;
    address_street: string | null;
    address_city: string | null;
    address_zip: string | null;
    address_country: string | null;
    /** AUT-3368: sale without customer data; the document names no recipient. */
    walk_in?: true;
  };

  vehicle: null | {
    make: string;
    model: string;
    year: number;
    engine_code: string | null;
    vin: string | null;
    plate: string | null;
  };

  ordering_customer?: InvoiceSnapshotOrderingCustomer;
  payer_reference?: InvoicePayerReference;
  /** AUT-4228 */
  warranty_claims?: InvoiceWarrantyClaim[];
  /** AUT-4423 */
  order_number?: string;
  /** AUT-4910 */
  customer_order_number?: string;
  mileage?: number;
  first_registration_date?: string;

  /** AUT-3583: trade-in car taken as part payment, printed below the total. */
  in_kind_offset?: { description: string; amount: string };

  /** AUT-4444: money already received as deposit, printed below the total. */
  deposit_paid?: { amount: string; received_on: string };
  down_payment?: true;

  items: Array<{
    description: string;
    quantity: string;
    unit_price: string;
    tax_rate: string;
    line_discount_type: string | null;
    line_discount_value: string | null;
    line_total: string | null;
    revenue_group_name: string | null;
    /** AUT-4352: the line is a fixed price; absent otherwise. */
    is_fixed_price?: boolean;
    /** AUT-4775: the line is given away; absent otherwise. */
    is_free_of_charge?: boolean;
    /** AUT-4228 */
    warranty_claim_id?: string;
    unit?: string;
    part_number?: string;
    /** AUT-4555: NoVA lines only. */
    nova_details?: NovaDetails;
    /** AUT-4537: collective invoice only. */
    delivery_id?: string;
  }>;

  snapshot_created_at: string;

  schema_version?: 1 | 2 | 3;
  /** AUT-4537: collective invoice only (schema 3). */
  deliveries?: InvoiceSnapshotV3Delivery[];
  template_version?: string;
  branding?: InvoiceSnapshotV2Branding;
  seller?: InvoiceSnapshotV2Seller;
  supply_date_from?: string;
  supply_date_to?: string;
  payment_terms?: {
    days: number;
    text: string;
  };
  currency?: 'EUR';
  tax_breakdown?: InvoiceSnapshotV2TaxBucket[];
  /** AUT-4550: money paid for the customer, shown apart from the VAT table. */
  pass_through_total?: string;
  /** AUT-4555: NoVA, shown apart from the VAT table. */
  nova_total?: string;
  document_kind?: 'INVOICE' | 'CREDIT_NOTE';
  credit_title?:
    | 'Stornorechnung'
    | 'Rechnungskorrektur'
    | 'Rechnungskorrektur – Altteilrückgabe'
    | 'Storno der Gutschrift';
  /** AUT-2954: set on the "Storno der Gutschrift" only. */
  reversed_credit_note?: { number: string; date: string };
  original_document?: {
    id: string;
    number: string;
    date: string;
    reason: string;
    snapshot_version: number;
  };
} & Partial<DocumentSnapshotLocaleFields>;

type InvoiceForSnapshot = Invoice & {
  items: InvoiceItem[];
  customer: Customer;
  vehicle: Vehicle | null;
  /** AUT-4285: frozen printable custom fields; absent on older documents. */
  custom_field_blocks?: SnapshotCustomFieldBlock[];
};

type DecimalLike = Prisma.Decimal | number | string;

const decimalToString = (value: DecimalLike): string => {
  if (value instanceof Prisma.Decimal) {
    return value.toFixed(2);
  }
  return new Prisma.Decimal(value).toFixed(2);
};

const optionalDecimalToString = (
  value: DecimalLike | null | undefined,
): string | null => {
  if (value === null || value === undefined) {
    return null;
  }
  return decimalToString(value);
};

/** What is left to pay after the part payments printed on the invoice; never below zero. */
export const amountDueAfterOffset = (
  total: string,
  ...offsets: string[]
): string =>
  Prisma.Decimal.max(
    0,
    offsets.reduce(
      (rest, offset) => rest.sub(offset),
      new Prisma.Decimal(total),
    ),
  ).toFixed(2);

export const buildInvoiceSnapshot = (
  invoice: InvoiceForSnapshot,
): InvoiceSnapshot => {
  return {
    id: invoice.id,
    invoice_number: invoice.invoice_number,
    date: invoice.date.toISOString(),
    due_date: invoice.due_date.toISOString(),

    total_net: decimalToString(invoice.total_net),
    total_tax: decimalToString(invoice.total_tax),
    total_gross: decimalToString(invoice.total_gross),
    notes: invoice.notes ?? null,
    tax_mode: invoice.tax_mode ?? InvoiceTaxMode.STANDARD,

    customer: {
      type: invoice.customer.type,
      company_name: invoice.customer.company_name ?? null,
      first_name: invoice.customer.first_name,
      last_name: invoice.customer.last_name,
      email: invoice.customer.email ?? null,
      phone: invoice.customer.phone ?? null,
      vat_id: invoice.customer.vat_id ?? null,
      address_street: invoice.customer.address_street ?? null,
      address_city: invoice.customer.address_city ?? null,
      address_zip: invoice.customer.address_zip ?? null,
      address_country: invoice.customer.address_country ?? null,
    },

    vehicle: invoice.vehicle
      ? {
          make: invoice.vehicle.make,
          model: invoice.vehicle.model,
          year: invoice.vehicle.year,
          engine_code: invoice.vehicle.engine_code ?? null,
          vin: invoice.vehicle.vin ?? null,
          plate: invoice.vehicle.plate ?? null,
        }
      : null,

    items: invoice.items.map((item) => ({
      description: descriptionWithTaxReason(item.description, item.tax_reason),
      quantity: decimalToString(item.quantity),
      unit_price: decimalToString(item.unit_price),
      tax_rate: decimalToString(item.tax_rate),
      line_discount_type: item.line_discount_type ?? null,
      line_discount_value: optionalDecimalToString(item.line_discount_value),
      line_total: optionalDecimalToString(item.line_total),
      revenue_group_name: item.revenue_group_name ?? null,
      ...(item.is_fixed_price ? { is_fixed_price: true } : {}),
      ...(item.is_free_of_charge ? { is_free_of_charge: true } : {}),
    })),

    snapshot_created_at: new Date().toISOString(),
  };
};
