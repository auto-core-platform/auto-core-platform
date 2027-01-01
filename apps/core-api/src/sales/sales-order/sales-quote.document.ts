import { Prisma } from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import {
  isoDay,
  plainBranding,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import { salesOrderTotals } from '../helpers/sales-order-invoice.helpers.js';

const LABELS = {
  de: {
    title: 'Angebot',
    date: 'Datum',
    validUntil: 'Gültig bis',
    customerOrderNumber: 'Ihre Bestellnummer',
    pos: 'Pos.',
    description: 'Bezeichnung',
    qty: 'Menge',
    unitPrice: 'Einzelpreis netto',
    discount: 'Rabatt',
    total: 'Summe netto',
    net: 'Netto',
    tax: 'USt.',
    gross: 'Gesamtbetrag',
  },
  en: {
    title: 'Quote',
    date: 'Date',
    validUntil: 'Valid until',
    customerOrderNumber: 'Your order number',
    pos: 'No.',
    description: 'Description',
    qty: 'Qty',
    unitPrice: 'Unit price net',
    discount: 'Discount',
    total: 'Total net',
    net: 'Net',
    tax: 'VAT',
    gross: 'Total amount',
  },
} as const;

export interface SalesQuoteDocumentData {
  order_number: string;
  /** AUT-4910 */
  payer_order_number?: string | null;
  createdAt: Date;
  quote_valid_until: Date | null;
  show_parts_discount: boolean | null;
  site: {
    name: string;
    legal_entity: {
      name: string;
      address_street: string | null;
      address_zip: string | null;
      address_city: string | null;
      email: string | null;
      phone: string | null;
      vat_id: string | null;
    } | null;
  } | null;
  customer: {
    company_name: string | null;
    first_name: string;
    last_name: string;
    address_street: string | null;
    address_zip: string | null;
    address_city: string | null;
  };
  items: (Parameters<typeof salesOrderTotals>[0][number] & {
    description: string;
    total: Prisma.Decimal;
  })[];
}

const present = (lines: (string | null | undefined)[]): string =>
  lines.filter((line): line is string => Boolean(line?.trim())).join('\n');

export function salesQuoteSellerName(
  data: Pick<SalesQuoteDocumentData, 'site'>,
): string {
  return data.site?.legal_entity?.name ?? data.site?.name ?? '';
}

export function salesQuoteCustomerName(
  customer: SalesQuoteDocumentData['customer'],
): string {
  return (
    customer.company_name || `${customer.first_name} ${customer.last_name}`
  );
}

export function formatSalesQuoteDate(
  date: Date,
  language: DisplayLanguage,
  timeZone = 'UTC',
): string {
  return new Intl.DateTimeFormat(language === 'de' ? 'de-AT' : 'en-GB', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function formatters(language: DisplayLanguage) {
  const locale = language === 'de' ? 'de-AT' : 'en-IE';
  const money = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EUR',
  });
  const quantity = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  return {
    money: (value: Prisma.Decimal.Value) =>
      money.format(new Prisma.Decimal(value).toNumber()),
    quantity: (value: Prisma.Decimal) => quantity.format(value.toNumber()),
  };
}

type Line = SalesQuoteDocumentData['items'][number];

function discountText(
  line: Line,
  format: ReturnType<typeof formatters>,
): string {
  if (!line.line_discount_value || line.line_discount_value.isZero()) return '';
  return line.line_discount_type === 'PERCENTAGE'
    ? `${format.quantity(line.line_discount_value)} %`
    : format.money(line.line_discount_value);
}

function linesTable(
  data: SalesQuoteDocumentData,
  language: DisplayLanguage,
): TypstDocument['snapshot']['blocks'][number] {
  const t = LABELS[language];
  const format = formatters(language);
  // A customer who sees no discount gets the net price per unit instead.
  const hidden = data.show_parts_discount === false;
  const discounted =
    !hidden && data.items.some((line) => discountText(line, format));
  const discountColumn = discounted
    ? [{ label: t.discount, width_mm: 20, align: 'right' as const }]
    : [];
  return {
    type: 'table',
    columns: [
      { label: t.pos, width_mm: 11, align: 'left' },
      { label: t.description, width_mm: null, align: 'left' },
      { label: t.qty, width_mm: 16, align: 'right' },
      { label: t.unitPrice, width_mm: 30, align: 'right' },
      ...discountColumn,
      { label: t.total, width_mm: 26, align: 'right' },
    ],
    rows: data.items.map((line, index) => ({
      cells: [
        String(index + 1),
        line.description,
        format.quantity(line.quantity),
        format.money(hidden ? line.total.div(line.quantity) : line.unit_price),
        ...(discounted ? [discountText(line, format)] : []),
        format.money(line.total),
      ],
    })),
  };
}

export function buildSalesQuoteDocument(
  tenantId: string,
  data: SalesQuoteDocumentData,
  language: DisplayLanguage,
): TypstDocument {
  const t = LABELS[language];
  const format = formatters(language);
  const heading = `${t.title} ${data.order_number}`;
  const entity = data.site?.legal_entity;
  const totals = salesOrderTotals(data.items, null);
  const validUntil = data.quote_valid_until
    ? formatSalesQuoteDate(data.quote_valid_until, language)
    : '–';
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: language,
      title: heading,
      issued_on: isoDay(data.createdAt),
      footer: { label: heading, page_numbers: true },
      watermark: null,
      branding: plainBranding(),
      blocks: [
        { type: 'title', text: heading },
        {
          type: 'columns',
          columns: [
            [
              {
                type: 'text',
                text: salesQuoteSellerName(data),
                style: 'strong',
              },
              {
                type: 'text',
                text: present([
                  entity?.address_street,
                  `${entity?.address_zip ?? ''} ${entity?.address_city ?? ''}`,
                  entity?.vat_id,
                  entity?.email,
                  entity?.phone,
                ]),
              },
            ],
            [
              {
                type: 'text',
                text: salesQuoteCustomerName(data.customer),
                style: 'strong',
              },
              {
                type: 'text',
                text: present([
                  data.customer.address_street,
                  `${data.customer.address_zip ?? ''} ${data.customer.address_city ?? ''}`,
                ]),
              },
            ],
          ],
        },
        {
          type: 'fields',
          label_width_mm: 30,
          rows: [
            {
              label: t.date,
              value: formatSalesQuoteDate(
                data.createdAt,
                language,
                'Europe/Vienna',
              ),
            },
            { label: t.validUntil, value: validUntil },
            ...(data.payer_order_number
              ? [
                  {
                    label: t.customerOrderNumber,
                    value: data.payer_order_number,
                  },
                ]
              : []),
          ],
        },
        linesTable(data, language),
        {
          type: 'totals',
          rows: [
            { label: t.net, value: format.money(totals.totalNet) },
            { label: t.tax, value: format.money(totals.totalTax) },
            {
              label: t.gross,
              value: format.money(totals.totalGross),
              strong: true,
            },
          ],
        },
      ],
    },
  };
}

export function buildSalesQuoteEmail(
  data: SalesQuoteDocumentData,
  language: DisplayLanguage,
): { subject: string; text: string } {
  const seller = salesQuoteSellerName(data);
  const validUntil = data.quote_valid_until
    ? formatSalesQuoteDate(data.quote_valid_until, language)
    : '–';
  const name = salesQuoteCustomerName(data.customer);
  if (language === 'en') {
    return {
      subject: `Quote ${data.order_number} from ${seller}`,
      text: [
        `Dear ${name},`,
        '',
        `please find our quote ${data.order_number} attached as PDF. It is valid until ${validUntil}.`,
        '',
        'Kind regards',
        seller,
      ].join('\n'),
    };
  }
  return {
    subject: `Angebot ${data.order_number} von ${seller}`,
    text: [
      `Guten Tag ${name},`,
      '',
      `anbei erhalten Sie unser Angebot ${data.order_number} als PDF. Es ist gültig bis ${validUntil}.`,
      '',
      'Freundliche Grüße',
      seller,
    ].join('\n'),
  };
}
