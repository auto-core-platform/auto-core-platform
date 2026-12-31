/**
 * The account statement of one customer and one legal entity as Typst blocks (AUT-4210):
 * open invoices with due date and part payments, credit, sum and bank details.
 */
import type { DisplayLanguage } from '@prisma/client';
import { createDocumentNumberFormatter } from '../../../common/format/document-number-format.js';
import { formatDocumentDate } from '../../../common/format/document-format.js';
import { DEFAULT_FORMAT_LOCALE } from '../../../common/i18n/display-language.js';
import { createPdfTranslator } from '../../../common/i18n/pdf-i18n.js';
import { buildRecipientName } from '../../../customer/customer-salutation.js';
import { formatAddressCountry } from '../../../invoices/format-address-country.js';
import type {
  buildCustomerSnapshot,
  buildSellerSnapshot,
} from '../../../invoices/invoice-snapshot-v2.helpers.js';
import {
  letterheadBranding,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
  type TypstField,
} from '../../../pdf-typst/typst-document.js';

export type CustomerStatementRow = {
  invoiceNumber: string | null;
  invoiceDay: string;
  dueDay: string;
  currency: string;
  gross: string;
  credited: string;
  paid: string;
  outstanding: string;
};

export type CustomerStatementData = {
  /** Vienna calendar day. */
  statementDay: string;
  language: DisplayLanguage;
  customer: ReturnType<typeof buildCustomerSnapshot>;
  seller: ReturnType<typeof buildSellerSnapshot>;
  branding: Parameters<typeof letterheadBranding>[0] | undefined;
  rows: CustomerStatementRow[];
  /** Sum of the EUR rows, the figure of the page. */
  total: string;
  /** Customer credit, not deducted from the total. */
  credit: string;
};

type Translate = ReturnType<typeof createPdfTranslator>;

const zipCity = (zip: string | null, city: string | null) =>
  [zip, city].filter(Boolean).join(' ');

/** One text block of the filled lines; none when all are empty. */
const textBlock = (lines: (string | null | undefined)[]): TypstBlock[] => {
  const joined = lines.filter(Boolean).join('\n');
  return joined ? [{ type: 'text', text: joined }] : [];
};

const field = (label: string, value: string): TypstField => ({
  label: `${label}:`,
  value,
});

const optionalField = (label: string, value: string | null): TypstField[] =>
  value ? [field(label, value)] : [];

function headerBlock(
  data: CustomerStatementData,
  t: Translate,
  day: (value: string) => string,
): TypstBlock {
  const { seller } = data;
  return {
    type: 'columns',
    widths: [1, 1],
    columns: [
      [
        { type: 'text', text: seller.name, style: 'strong' },
        ...textBlock([
          seller.address_street,
          seller.address_line2,
          zipCity(seller.address_zip, seller.address_city),
          seller.phone,
          seller.email,
          seller.vat_id,
        ]),
      ],
      [
        {
          type: 'fields',
          align: 'right',
          rows: [field(t('statement.dateLabel'), day(data.statementDay))],
        },
      ],
    ],
  };
}

function recipientBlocks(
  data: CustomerStatementData,
  t: Translate,
): TypstBlock[] {
  const { customer, seller, language } = data;
  return [
    { type: 'section', text: t('statement.recipientLabel') },
    {
      type: 'text',
      text: buildRecipientName(customer, language),
      style: 'strong',
    },
    ...textBlock([
      customer.address_street,
      zipCity(customer.address_zip, customer.address_city),
      formatAddressCountry(
        customer.address_country,
        seller.country_iso,
        language,
      ),
    ]),
  ];
}

function invoiceTable(
  rows: CustomerStatementRow[],
  t: Translate,
  money: (value: string, currency: string) => string,
  day: (value: string) => string,
): TypstBlock {
  const amountColumn = (label: string) => ({
    label,
    width_mm: 25,
    align: 'right' as const,
  });
  return {
    type: 'table',
    columns: [
      { label: t('statement.invoiceHeader'), width_mm: null, align: 'left' },
      { label: t('statement.invoiceDateHeader'), width_mm: 21, align: 'right' },
      { label: t('statement.dueDateHeader'), width_mm: 21, align: 'right' },
      amountColumn(t('statement.grossHeader')),
      amountColumn(t('statement.creditedHeader')),
      amountColumn(t('statement.paidHeader')),
      amountColumn(t('statement.outstandingHeader')),
    ],
    rows: rows.map((row) => ({
      cells: [
        row.invoiceNumber ?? '',
        day(row.invoiceDay),
        day(row.dueDay),
        money(row.gross, row.currency),
        money(row.credited, row.currency),
        money(row.paid, row.currency),
        money(row.outstanding, row.currency),
      ],
    })),
  };
}

function paymentBlocks(
  data: CustomerStatementData,
  t: Translate,
): TypstBlock[] {
  const { seller, rows } = data;
  const reference = rows
    .map((row) => row.invoiceNumber)
    .filter(Boolean)
    .join(', ');
  return [
    { type: 'section', text: t('statement.paymentTitle') },
    {
      type: 'fields',
      rows: [
        field(t('statement.payeeLabel'), seller.name),
        ...optionalField(t('statement.bankLabel'), seller.bank_name),
        ...optionalField(t('statement.ibanLabel'), seller.iban),
        ...optionalField(t('statement.bicLabel'), seller.bic),
        ...optionalField(t('statement.referenceLabel'), reference),
      ],
    },
  ];
}

export function buildCustomerStatementDocument(
  data: CustomerStatementData,
  options: { tenantId: string; logoPng?: Buffer },
): TypstDocument {
  const t = createPdfTranslator(data.language);
  const day = (value: string) =>
    formatDocumentDate(`${value}T00:00:00.000Z`, DEFAULT_FORMAT_LOCALE);
  const money = (value: string, currency = 'EUR') =>
    createDocumentNumberFormatter(DEFAULT_FORMAT_LOCALE, currency).formatAmount(
      value,
    );
  const hasCredit = Number(data.credit) > 0;
  const hasForeign = data.rows.some((row) => row.currency !== 'EUR');
  const title = t('statement.title');
  const blocks: TypstBlock[] = [
    headerBlock(data, t, day),
    ...recipientBlocks(data, t),
    { type: 'title', text: title },
    ...(data.rows.length
      ? [invoiceTable(data.rows, t, money, day)]
      : textBlock([t('statement.noOpenInvoices')])),
    {
      type: 'totals',
      rows: [
        ...(hasCredit
          ? [field(t('statement.creditLabel'), money(data.credit))]
          : []),
        {
          ...field(t('statement.totalLabel'), money(data.total)),
          strong: true,
        },
      ],
    },
    ...textBlock([
      hasCredit ? t('statement.creditNotDeducted') : null,
      hasForeign ? t('statement.foreignNotSummed') : null,
    ]),
    ...(Number(data.total) > 0
      ? [{ type: 'keep' as const, blocks: paymentBlocks(data, t) }]
      : []),
  ];
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: options.tenantId,
      locale: data.language,
      title,
      issued_on: data.statementDay,
      footer: {
        label: `${title} ${day(data.statementDay)}`,
        page_numbers: true,
      },
      watermark: null,
      branding: data.branding
        ? letterheadBranding(data.branding)
        : plainBranding(),
      blocks,
    },
    logoPng: options.logoPng,
    substituteUnsupported: true,
  };
}
