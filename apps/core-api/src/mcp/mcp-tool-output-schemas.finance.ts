import { InvoiceStatus, InvoiceTaxMode } from '@prisma/client';
import { z } from 'zod';
import { INVOICE_PAYMENT_STATES } from '../finance/receivables/invoice-balance.js';
import {
  idString,
  nonEmptyString,
  nullableString,
  count,
  decimalString,
  nullableDecimalString,
  isoDateTime,
  nullableIsoDateTime,
  isoDateOnly,
  keysetPageShape,
  resultOf,
} from './mcp-tool-output-schemas.shared.js';

const invoiceCustomer = z.object({ id: idString, name: nonEmptyString });

/** AUT-2660: derived, never stored; null for drafts and cancelled invoices. */
const invoicePayment = z
  .object({
    payment_state: z.enum(INVOICE_PAYMENT_STATES),
    paid: decimalString,
    credited: decimalString,
    outstanding: decimalString,
    customer_credit: decimalString.describe(
      'Paid beyond the gross minus finalized credit notes (Kundenguthaben)',
    ),
  })
  .nullable();

const invoiceListRow = z.object({
  id: idString,
  number: nullableString,
  status: z.enum(InvoiceStatus),
  customer: invoiceCustomer,
  issued_at: isoDateTime,
  total_gross: decimalString,
  currency: nonEmptyString,
  payment: invoicePayment,
});

const orderLink = z
  .object({ id: idString, order_number: nullableString })
  .nullable();

const invoiceDetailShape = {
  id: idString,
  number: nullableString,
  status: z.enum(InvoiceStatus),
  tax_mode: z.enum(InvoiceTaxMode),
  currency: nonEmptyString,
  issued_at: isoDateTime,
  due_date: isoDateTime,
  amount_source: z.enum(['snapshot', 'stored']),
  customer: invoiceCustomer,
  payment: invoicePayment,
  workshop_order: orderLink,
  sales_order: orderLink,
  seller: z
    .looseObject({})
    .nullable()
    .describe(
      'Seller block as the invoice PDF prints it; null for drafts and for legacy snapshots',
    ),
  totals: z.object({
    net: decimalString,
    tax: decimalString,
    gross: decimalString,
  }),
  credit_notes: z.array(
    z.object({
      id: idString,
      number: nullableString,
      status: nonEmptyString,
      total_gross: decimalString,
      issued_at: nullableIsoDateTime,
    }),
  ),
  lines: z.array(
    z.object({
      description: z.string(),
      quantity: decimalString,
      unit_net: decimalString,
      tax_rate: decimalString,
      net: nullableDecimalString,
      gross: nullableDecimalString,
    }),
  ),
  lines_total: count,
  lines_truncated: z.boolean(),
};

export const mcpFinanceOutputSchemas = {
  list_invoices: resultOf(keysetPageShape(invoiceListRow)),
  get_invoice: resultOf(invoiceDetailShape),
  get_revenue_report: resultOf({
    period: z.object({
      from: isoDateOnly,
      to: isoDateOnly,
      timezone: nonEmptyString,
    }),
    site_id: idString,
    totals: z.object({
      net: decimalString,
      vat: decimalString,
      gross: decimalString,
    }),
    by_source: z.array(
      z.object({
        source: z.enum(['workshop', 'vehicle_sales', 'other']),
        net: decimalString,
        vat: decimalString,
        gross: decimalString,
      }),
    ),
    by_revenue_group: z.array(
      z.object({
        revenue_group_id: z.number().int().nullable(),
        name: nonEmptyString,
        net: decimalString,
        vat: decimalString,
        gross: decimalString,
      }),
    ),
    by_cost_bearer: z.array(
      z.object({
        cost_bearer: z.enum(['CUSTOMER', 'WARRANTY', 'GOODWILL', 'INTERNAL']),
        net: decimalString,
        vat: decimalString,
        gross: decimalString,
      }),
    ),
    invoice_count: count,
    previous: z
      .object({
        period: z.object({
          from: isoDateOnly,
          to: isoDateOnly,
          timezone: nonEmptyString,
        }),
        site_id: idString,
        totals: z.object({
          net: decimalString,
          vat: decimalString,
          gross: decimalString,
        }),
        by_source: z.array(
          z.object({
            source: z.enum(['workshop', 'vehicle_sales', 'other']),
            net: decimalString,
            vat: decimalString,
            gross: decimalString,
          }),
        ),
        by_revenue_group: z.array(
          z.object({
            revenue_group_id: z.number().int().nullable(),
            name: nonEmptyString,
            net: decimalString,
            vat: decimalString,
            gross: decimalString,
          }),
        ),
        by_cost_bearer: z.array(
          z.object({
            cost_bearer: z.enum([
              'CUSTOMER',
              'WARRANTY',
              'GOODWILL',
              'INTERNAL',
            ]),
            net: decimalString,
            vat: decimalString,
            gross: decimalString,
          }),
        ),
        invoice_count: count,
      })
      .optional(),
  }),
};
